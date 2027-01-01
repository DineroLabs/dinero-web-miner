//! Small WebSocket adapter for the SV2 Noise transport. The native TCP
//! transport depends on Tokio. We reuse snow and Dinero's actual wire codec.
use super::Result;
use snow::{HandshakeState, TransportState};

pub const BAD: &str = "Unexpected pool message";
pub const NOISE: &str = "Noise_NX_25519_ChaChaPoly_BLAKE2s";
pub const SETUP: u8 = 0x00;
pub const SETUP_OK: u8 = 0x01;
pub const OPEN: u8 = 0x10;
pub const OPEN_OK: u8 = 0x11;
pub const JOB: u8 = 0x15;
pub const SUBMIT: u8 = 0x1a;
pub const ACCEPTED: u8 = 0x1c;
pub const REJECTED: u8 = 0x1d;
pub const PREV: u8 = 0x20;
pub const TARGET: u8 = 0x22;
pub const REWARD: u8 = 0x23;
pub const WINDOW: u8 = 0x24;

pub fn check_pin(hs: &mut HandshakeState, packet: &[u8], pin: &[u8; 32]) -> Result<()> {
    if packet.len() != 96 || hs.read_message(packet, &mut [0; 1024]).map_err(|_| BAD)? != 0 {
        return Err(BAD);
    }
    if hs.get_remote_static() != Some(pin.as_slice()) {
        return Err("Pool identity mismatch");
    }
    Ok(())
}

pub fn parse(plain: &[u8]) -> Result<(u8, &[u8])> {
    if plain.len() < 6 || plain[..2] != [0, 0] {
        return Err(BAD);
    }
    let size = u32::from_le_bytes([plain[3], plain[4], plain[5], 0]) as usize;
    if size != plain.len() - 6 {
        return Err(BAD);
    }
    Ok((plain[2], &plain[6..]))
}

pub fn decrypt(session: &mut TransportState, packet: &[u8]) -> Result<Vec<u8>> {
    if !(22..=65535).contains(&packet.len()) {
        return Err(BAD);
    }
    let mut plain = vec![0; packet.len()];
    let n = session.read_message(packet, &mut plain).map_err(|_| BAD)?;
    plain.truncate(n);
    Ok(plain)
}

pub fn encrypt(session: &mut TransportState, kind: u8, data: &[u8]) -> Result<Vec<u8>> {
    if data.len() > 65535 - 22 {
        return Err(BAD);
    }
    let mut plain = vec![0, 0, kind];
    plain.extend_from_slice(&(data.len() as u32).to_le_bytes()[..3]);
    plain.extend_from_slice(data);
    let mut packet = vec![0; plain.len() + 16];
    let n = session
        .write_message(&plain, &mut packet)
        .map_err(|_| BAD)?;
    packet.truncate(n);
    Ok(packet)
}
