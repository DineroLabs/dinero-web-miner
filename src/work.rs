//! One pool channel supplies a job to one or two independent workers.
//! A worker never receives transport keys or a payout address.
use super::*;
use wire::NEW_TEMPLATE_DINERO_SIZE as SIZE;

pub fn candidate(job: &NewTemplateDinero, nonce: u32) -> SubmitSharesDinero {
    SubmitSharesDinero {
        channel_id: 0,
        sequence_number: 0,
        job_id: job.template_id as u32,
        nonce,
        timestamp: job.timestamp,
        version: job.version,
    }
}

#[wasm_bindgen]
pub struct WorkerJob {
    job: NewTemplateDinero,
    target: [u8; 32],
    next: Option<u32>,
    stride: u32,
    attempts: u32,
}

#[wasm_bindgen]
impl WorkerJob {
    #[wasm_bindgen(constructor)]
    pub fn new(data: &[u8], index: u32, workers: u32) -> std::result::Result<Self, String> {
        if !(1..=2).contains(&workers) || index >= workers || data.len() != SIZE + 32 {
            return Err("Invalid worker assignment".into());
        }
        let job = wire::decode_new_template(&data[..SIZE]).map_err(|_| BAD)?;
        if job.difficulty != REGTEST_BITS || job.future_template {
            return Err(BAD.into());
        }
        let target = data[SIZE..].try_into().map_err(|_| BAD)?;
        if target == [0; 32] {
            return Err(BAD.into());
        }
        Ok(Self {
            job,
            target,
            next: Some(index),
            stride: workers,
            attempts: 0,
        })
    }

    pub fn attempts(&self) -> u32 {
        self.attempts
    }

    // Work is deliberately bounded so messages and termination stay responsive.
    pub fn step(&mut self) -> std::result::Result<Option<u32>, String> {
        for _ in 0..2048 {
            let nonce = self.take_nonce().ok_or("Worker nonce range exhausted")?;
            self.attempts = self.attempts.checked_add(1).ok_or("Session limit")?;
            if HeaderAssembly::hash(&self.job, &candidate(&self.job, nonce)) < self.target {
                return Ok(Some(nonce));
            }
        }
        Ok(None)
    }
}

impl WorkerJob {
    fn take_nonce(&mut self) -> Option<u32> {
        let nonce = self.next?;
        self.next = nonce.checked_add(self.stride);
        Some(nonce)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn assignment() -> Vec<u8> {
        let mut data = crate::tests::job(REGTEST_BITS);
        data.truncate(SIZE);
        data.extend([0xff; 32]);
        data
    }
    #[test]
    fn two_workers_cover_the_same_range_as_one_without_overlap() {
        let data = assignment();
        let mut single = WorkerJob::new(&data, 0, 1).unwrap();
        let mut even = WorkerJob::new(&data, 0, 2).unwrap();
        let mut odd = WorkerJob::new(&data, 1, 2).unwrap();
        for _ in 0..50_000 {
            assert_eq!(single.take_nonce(), even.take_nonce());
            assert_eq!(single.take_nonce(), odd.take_nonce());
        }
        even.next = Some(u32::MAX - 1);
        odd.next = Some(u32::MAX);
        assert_eq!(even.take_nonce(), Some(u32::MAX - 1));
        assert_eq!(odd.take_nonce(), Some(u32::MAX));
        assert_eq!(even.take_nonce(), None);
        assert_eq!(odd.take_nonce(), None);
    }
    #[test]
    fn bad_worker_assignments_are_refused() {
        let data = assignment();
        for (index, n) in [(1, 1), (2, 2), (0, 0), (0, 3)] {
            assert!(WorkerJob::new(&data, index, n).is_err());
        }
        assert!(WorkerJob::new(&data[..SIZE], 0, 1).is_err());
    }
}
