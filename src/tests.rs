use super::*;
use dinero_sv2_common::{SubmitSharesError, SubmitSharesSuccess, WindowStatus};

fn address(hrp: &str, version: bech32::Fe32, length: usize) -> String {
    bech32::segwit::encode(bech32::Hrp::parse(hrp).unwrap(), version, &vec![7; length]).unwrap()
}
fn sample() -> String {
    address("rdin", bech32::Fe32::P, 32)
}

#[test]
fn exact_script_and_network() {
    let real = address("din", bech32::Fe32::P, 32);
    assert_eq!(address_kind(&real), "din");
    assert!(Miner::new(&real, &[1; 32]).is_err());
    assert_eq!(address_kind(&sample().to_uppercase()), "rdin");
    let mut script = vec![0x51, 0x20];
    script.extend([7; 32]);
    assert_eq!(destination(&sample()).unwrap(), script);
    assert!(Miner::new(&sample(), &[1; 31]).is_err());
}

#[test]
fn invalid_address_forms() {
    let mut damaged = sample();
    damaged.replace_range(7..8, if &damaged[7..8] == "x" { "y" } else { "x" });
    for value in [
        damaged,
        sample().replacen('r', "R", 1),
        address("dins", bech32::Fe32::P, 32),
        address("tdin", bech32::Fe32::P, 32),
        address("rdin", bech32::Fe32::Q, 20),
        address("rdin", bech32::Fe32::P, 24),
        address("din", bech32::Fe32::R, 32),
        String::new(),
    ] {
        assert_eq!(address_kind(&value), "");
        assert!(Miner::new(&value, &[0; 32]).is_err());
    }
}

#[test]
fn refuses_wrong_pool_before_channel() {
    let mut client = Miner::new(&sample(), &[0; 32]).unwrap();
    let keys = Builder::new(NOISE.parse().unwrap())
        .generate_keypair()
        .unwrap();
    let mut server = Builder::new(NOISE.parse().unwrap())
        .local_private_key(&keys.private)
        .build_responder()
        .unwrap();
    server
        .read_message(&client.hello().unwrap(), &mut [0; 1024])
        .unwrap();
    let mut response = [0; 1024];
    let n = server.write_message(&[], &mut response).unwrap();
    assert_eq!(
        client.receive(&response[..n]).unwrap_err(),
        "Pool identity mismatch"
    );
    assert!(!client.ready());
    assert!(client.transport.is_none());
}

#[test]
fn refuses_bad_frames() {
    for b in [
        &[][..],
        &[1, 0, 1, 0, 0, 0],
        &[0, 0, 1, 1, 0, 0],
        &[0, 0, 1, 0, 0, 0, 7],
    ] {
        assert!(parse(b).is_err());
    }
    assert_eq!(parse(&[0, 0, 1, 1, 0, 0, 7]), Ok((1, &[7][..])));
}

fn tip(bits: u32) -> Vec<u8> {
    wire::encode_set_new_prev_hash(&SetNewPrevHash {
        channel_id: 4,
        prev_hash: [1; 32],
        min_ntime: 10,
        nbits: bits,
    })
}

pub(crate) fn job(bits: u32) -> Vec<u8> {
    wire::encode_job_height(
        &NewTemplateDinero {
            template_id: 14,
            future_template: false,
            version: 1,
            prev_block_hash: [1; 32],
            merkle_root: [2; 32],
            utreexo_root: [3; 32],
            timestamp: 10,
            difficulty: bits,
            coinbase_outputs_commitment: [0; 32],
        },
        Some(27),
    )
}

#[test]
fn only_regtest_work_after_shared_status_and_invalidated_on_new_tip() {
    let mut m = Miner::new(&sample(), &[1; 32]).unwrap();
    m.channel = 4;
    assert!(m.assignment().is_empty());
    assert!(m.on_work(PREV, &tip(0x1d00ffff)).is_err());
    assert!(m.on_work(JOB, &job(REGTEST_BITS)).is_err());
    m.on_work(PREV, &tip(REGTEST_BITS)).unwrap();
    assert!(m.on_work(JOB, &job(0x1d00ffff)).is_err());
    m.on_work(PREV, &tip(REGTEST_BITS)).unwrap();
    m.on_work(JOB, &job(REGTEST_BITS)).unwrap();
    assert!(!m.ready());
    let status = sv2::encode_window_status(&WindowStatus {
        channel_id: 4,
        window_bps: 500,
        window_shares: 1,
    })
    .unwrap();
    m.on_work(WINDOW, &status).unwrap();
    assert!(m.ready());
    assert_eq!(m.height(), 27);
    m.on_work(PREV, &tip(REGTEST_BITS)).unwrap();
    assert!(!m.ready());
    assert!(m.submit(0).is_err());
}

#[test]
fn acks_must_match_one_pending_share() {
    let mut m = Miner::new(&sample(), &[1; 32]).unwrap();
    m.channel = 4;
    m.pending = true;
    m.sequence = 42;
    let ack = |channel_id, last_sequence_number, count| {
        wire::encode_submit_shares_success(&SubmitSharesSuccess {
            channel_id,
            last_sequence_number,
            new_submits_accepted_count: count,
            new_shares_sum: 1,
        })
    };
    assert!(m.on_work(ACCEPTED, &ack(5, 42, 1)).is_err());
    assert!(m.on_work(ACCEPTED, &ack(4, 43, 1)).is_err());
    assert!(m.on_work(ACCEPTED, &ack(4, 42, 2)).is_err());
    assert_eq!(m.accepted(), 0);
    m.on_work(ACCEPTED, &ack(4, 42, 1)).unwrap();
    assert!(m.on_work(ACCEPTED, &ack(4, 42, 1)).is_err());
    assert_eq!(m.accepted(), 1);
    m.pending = true;
    m.sequence = 43;
    let nack = wire::encode_submit_shares_error(&SubmitSharesError {
        channel_id: 4,
        sequence_number: 43,
        error_code: b"stale-share".to_vec(),
    })
    .unwrap();
    m.on_work(REJECTED, &nack).unwrap();
    assert_eq!((m.accepted(), m.rejected(), m.pending()), (1, 1, false));
}
