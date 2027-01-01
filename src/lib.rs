//! Regtest-only shared mining. The relay transports opaque Noise packets.
//! Each worker owns one session, one job and at most one unacknowledged share.
#![forbid(unsafe_code)]

use dinero_sv2_codec::{self as wire, sv2};
use dinero_sv2_common::{
    HeaderAssembly, NewTemplateDinero, OpenStandardMiningChannel, SetNewPrevHash, SetRewardMode,
    SetupConnection, SubmitSharesDinero, PROTOCOL_MINING, PROTOCOL_VERSION,
};
use snow::{Builder, HandshakeState, TransportState};
use wasm_bindgen::prelude::*;

mod protocol;
use protocol::*;

type Result<T> = std::result::Result<T, &'static str>;
const REGTEST_BITS: u32 = 0x207fffff;
const REQUEST: u32 = 1;

fn payout(address: &str) -> Result<(String, Vec<u8>)> {
    let (network, version, program) =
        bech32::segwit::decode(address.trim()).map_err(|_| "Invalid address or checksum")?;
    if version != bech32::Fe32::P || program.len() != 32 {
        return Err("Use a Standard Taproot address");
    }
    let network = network.as_str().to_ascii_lowercase();
    if network != "din" && network != "rdin" {
        return Err("Unsupported address network");
    }
    let mut script = vec![0x51, 0x20];
    script.extend(program);
    Ok((network, script))
}

#[wasm_bindgen]
pub fn address_kind(address: &str) -> String {
    payout(address).map(|v| v.0).unwrap_or_default()
}

fn regtest_script(address: &str) -> Result<Vec<u8>> {
    let (network, script) = payout(address)?;
    if network != "rdin" {
        return Err("Only disposable regtest addresses can mine here");
    }
    Ok(script)
}

#[wasm_bindgen]
pub fn destination(address: &str) -> std::result::Result<Vec<u8>, String> {
    regtest_script(address).map_err(str::to_owned)
}

#[derive(PartialEq)]
enum Phase {
    Initial,
    Hello,
    Setup,
    Channel,
    Work,
}

#[wasm_bindgen]
pub struct Miner {
    phase: Phase,
    pin: [u8; 32],
    script: Vec<u8>,
    handshake: Option<HandshakeState>,
    transport: Option<TransportState>,
    channel: u32,
    target: [u8; 32],
    tip: Option<SetNewPrevHash>,
    job: Option<NewTemplateDinero>,
    window_ready: bool,
    height: u32,
    sequence: u32,
    pending: bool,
    nonce: u32,
    attempts: u32,
    accepted: u32,
    rejected: u32,
}

#[wasm_bindgen]
impl Miner {
    #[wasm_bindgen(constructor)]
    pub fn new(address: &str, pin: &[u8]) -> std::result::Result<Miner, String> {
        Ok(Miner {
            pin: pin.try_into().map_err(|_| "Missing test pool pin")?,
            script: regtest_script(address)?,
            phase: Phase::Initial,
            handshake: None,
            transport: None,
            channel: 0,
            target: [0; 32],
            tip: None,
            job: None,
            window_ready: false,
            height: 0,
            sequence: 0,
            pending: false,
            nonce: 0,
            attempts: 0,
            accepted: 0,
            rejected: 0,
        })
    }

    /// Return one Noise message per WebSocket binary message.
    pub fn hello(&mut self) -> std::result::Result<Vec<u8>, String> {
        if self.phase != Phase::Initial {
            return Err("Already started".into());
        }
        let mut hs = Builder::new(NOISE.parse().map_err(|_| "Unsupported Noise profile")?)
            .build_initiator()
            .map_err(|_| "Cannot start Noise")?;
        let mut buf = vec![0; 1024];
        let n = hs
            .write_message(&[], &mut buf)
            .map_err(|_| "Noise handshake failed")?;
        buf.truncate(n);
        self.handshake = Some(hs);
        self.phase = Phase::Hello;
        Ok(buf)
    }

    pub fn receive(&mut self, packet: &[u8]) -> std::result::Result<Vec<u8>, String> {
        self.process(packet).map_err(str::to_owned)
    }

    pub fn step(&mut self) -> std::result::Result<Vec<u8>, String> {
        self.batch().map_err(str::to_owned)
    }

    pub fn height(&self) -> u32 {
        self.height
    }
    pub fn attempts(&self) -> u32 {
        self.attempts
    }
    pub fn accepted(&self) -> u32 {
        self.accepted
    }
    pub fn rejected(&self) -> u32 {
        self.rejected
    }
    pub fn pending(&self) -> bool {
        self.pending
    }
    pub fn ready(&self) -> bool {
        self.job.is_some() && self.window_ready && !self.pending
    }
}

impl Miner {
    fn process(&mut self, packet: &[u8]) -> Result<Vec<u8>> {
        if self.phase == Phase::Hello {
            let mut hs = self.handshake.take().ok_or("Missing handshake")?;
            check_pin(&mut hs, packet, &self.pin)?;
            self.transport = Some(hs.into_transport_mode().map_err(|_| "Noise setup failed")?);
            self.phase = Phase::Setup;
            let setup = SetupConnection {
                protocol: PROTOCOL_MINING,
                min_version: PROTOCOL_VERSION,
                max_version: PROTOCOL_VERSION,
                flags: sv2::FLAG_JOB_HEIGHT,
                user_agent: b"dinero-web-miner/regtest".to_vec(),
            };
            return self.encrypt(
                SETUP,
                &wire::encode_setup_connection(&setup).map_err(|_| BAD)?,
            );
        }

        let transport = self.transport.as_mut().ok_or(BAD)?;
        let plain = decrypt(transport, packet)?;
        let (message, payload) = parse(&plain)?;
        match (&self.phase, message) {
            (Phase::Setup, SETUP_OK) => {
                let (s, _) =
                    sv2::decode_setup_success_with_pool_version(payload).map_err(|_| BAD)?;
                if s.used_version != PROTOCOL_VERSION || s.flags != sv2::FLAG_JOB_HEIGHT {
                    return Err("Test pool protocol mismatch");
                }
                self.phase = Phase::Channel;
                let request = OpenStandardMiningChannel {
                    request_id: REQUEST,
                    user_identity: b"browser-regtest".to_vec(),
                    nominal_hash_rate_bits: 0.0f32.to_bits(), // local pool uses fixed difficulty
                    max_target: [255; 32],
                };
                self.encrypt(
                    OPEN,
                    &wire::encode_open_standard_mining_channel(&request).map_err(|_| BAD)?,
                )
            }
            (Phase::Channel, OPEN_OK) => {
                let opened =
                    wire::decode_open_standard_mining_channel_success(payload).map_err(|_| BAD)?;
                if opened.request_id != REQUEST || opened.target == [0; 32] {
                    return Err(BAD);
                }
                self.channel = opened.channel_id;
                self.target = opened.target;
                self.phase = Phase::Work;
                let shared = SetRewardMode {
                    channel_id: self.channel,
                    mode: 1,
                    payout_script: self.script.clone(),
                };
                self.encrypt(
                    REWARD,
                    &sv2::encode_set_reward_mode(&shared).map_err(|_| BAD)?,
                )
            }
            (Phase::Work, _) => {
                self.on_work(message, payload)?;
                Ok(Vec::new())
            }
            _ => Err(BAD),
        }
    }

    fn on_work(&mut self, message: u8, payload: &[u8]) -> Result<()> {
        match message {
            PREV => {
                self.job = None;
                self.window_ready = false;
                self.height = 0;
                let tip = wire::decode_set_new_prev_hash(payload).map_err(|_| BAD)?;
                if tip.channel_id != self.channel || tip.nbits != REGTEST_BITS {
                    return Err("Expected a local regtest job");
                }
                self.tip = Some(tip);
            }
            JOB => {
                let tip = self.tip.take().ok_or(BAD)?;
                let (job, height) = wire::decode_job_height(payload, true).map_err(|_| BAD)?;
                if job.prev_block_hash != tip.prev_hash
                    || job.timestamp < tip.min_ntime
                    || job.future_template
                    || job.difficulty != REGTEST_BITS
                {
                    return Err(BAD);
                }
                self.nonce = 0;
                self.height = height.ok_or(BAD)?;
                self.job = Some(job);
            }
            WINDOW => {
                let status = sv2::decode_window_status(payload).map_err(|_| BAD)?;
                if status.channel_id != self.channel
                    || self.job.is_none()
                    || status.window_bps > 10000
                {
                    return Err(BAD);
                }
                self.window_ready = true;
            }
            TARGET => {
                let target = wire::decode_set_target(payload).map_err(|_| BAD)?;
                if target.channel_id != self.channel || target.max_target == [0; 32] {
                    return Err(BAD);
                }
                self.target = target.max_target;
            }
            ACCEPTED => {
                let ack = wire::decode_submit_shares_success(payload).map_err(|_| BAD)?;
                if !self.pending
                    || ack.channel_id != self.channel
                    || ack.last_sequence_number != self.sequence
                    || ack.new_submits_accepted_count != 1
                {
                    return Err(BAD);
                }
                self.accepted += 1;
                self.pending = false;
            }
            REJECTED => {
                let nack = wire::decode_submit_shares_error(payload).map_err(|_| BAD)?;
                if !self.pending
                    || nack.channel_id != self.channel
                    || nack.sequence_number != self.sequence
                {
                    return Err(BAD);
                }
                self.rejected += 1;
                self.pending = false;
            }
            _ => return Err(BAD),
        }
        Ok(())
    }

    fn batch(&mut self) -> Result<Vec<u8>> {
        if !self.ready() {
            return Ok(Vec::new());
        }
        let job = self.job.as_ref().ok_or(BAD)?;
        for _ in 0..2048 {
            let share = SubmitSharesDinero {
                channel_id: self.channel,
                sequence_number: self.sequence.checked_add(1).ok_or(BAD)?,
                job_id: job.template_id as u32,
                nonce: self.nonce,
                timestamp: job.timestamp,
                version: job.version,
            };
            self.nonce = self.nonce.checked_add(1).ok_or("Wait for new job")?;
            self.attempts = self.attempts.checked_add(1).ok_or("Session limit")?;
            if HeaderAssembly::hash(job, &share) < self.target {
                self.sequence = share.sequence_number;
                self.pending = true;
                // In this easy regtest profile a submitted share can also win
                // a block. Wait for a fresh template, even after a stale reply.
                self.job = None;
                return self.encrypt(SUBMIT, &wire::encode_submit_shares(&share));
            }
        }
        Ok(Vec::new())
    }

    fn encrypt(&mut self, kind: u8, payload: &[u8]) -> Result<Vec<u8>> {
        encrypt(self.transport.as_mut().ok_or(BAD)?, kind, payload)
    }
}

#[cfg(test)]
mod tests;
