#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum BatchFailureAction {
    Skip,
    Failed,
    Stop,
    Recover,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(crate) struct BatchCounts {
    pub(crate) total: usize,
    pub(crate) updated: usize,
    pub(crate) skipped: usize,
    pub(crate) failed: usize,
}

impl BatchCounts {
    pub(crate) fn processed(self) -> usize {
        self.updated + self.skipped + self.failed
    }
}

pub(crate) struct BatchOutcome<E> {
    pub(crate) counts: BatchCounts,
    pub(crate) recovery_error: Option<E>,
}

/// Runs one person at a time in cohort order. Each successful write is reconciled before the
/// next person starts; a proven rejection is counted, while an uncertain outcome latches the
/// shared recovery requirement and stops immediately.
pub(crate) fn run<C, I, P, E>(
    capture: impl FnOnce() -> Result<(C, Vec<I>), E>,
    mut on_progress: impl FnMut(BatchCounts),
    mut prepare: impl FnMut(&C, I) -> Result<P, E>,
    mut context_is_current: impl FnMut(&C, &P) -> Result<(), E>,
    mut execute: impl FnMut(P) -> Result<(), E>,
    mut classify: impl FnMut(&E) -> BatchFailureAction,
    mut recover: impl FnMut(&C, &E) -> Result<(), E>,
) -> Result<BatchOutcome<E>, E> {
    let (context, items) = capture()?;
    let mut counts = BatchCounts {
        total: items.len(),
        ..BatchCounts::default()
    };
    on_progress(counts);

    for item in items {
        let result = prepare(&context, item).and_then(|prepared| {
            context_is_current(&context, &prepared)?;
            execute(prepared)
        });
        match result {
            Ok(()) => counts.updated += 1,
            Err(error) => match classify(&error) {
                BatchFailureAction::Skip => counts.skipped += 1,
                BatchFailureAction::Failed => counts.failed += 1,
                BatchFailureAction::Stop => return Err(error),
                BatchFailureAction::Recover => {
                    recover(&context, &error)?;
                    return Ok(BatchOutcome {
                        counts,
                        recovery_error: Some(error),
                    });
                }
            },
        }
        on_progress(counts);
    }

    Ok(BatchOutcome {
        counts,
        recovery_error: None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[derive(Debug, PartialEq, Eq)]
    enum TestError {
        Skip,
        Failed,
        Stop,
        Recover,
    }

    fn classify(error: &TestError) -> BatchFailureAction {
        match error {
            TestError::Skip => BatchFailureAction::Skip,
            TestError::Failed => BatchFailureAction::Failed,
            TestError::Stop => BatchFailureAction::Stop,
            TestError::Recover => BatchFailureAction::Recover,
        }
    }

    #[test]
    fn counts_rejections_and_continues_in_cohort_order() {
        let mut prepared = Vec::new();
        let mut executed = Vec::new();
        let mut progress = Vec::new();

        let outcome = run(
            || Ok(((), vec![1, 2, 3])),
            |counts| progress.push(counts),
            |(), item| {
                prepared.push(item);
                Ok(item)
            },
            |(), _| Ok(()),
            |item| {
                executed.push(item);
                match item {
                    2 => Err(TestError::Skip),
                    3 => Err(TestError::Failed),
                    _ => Ok(()),
                }
            },
            classify,
            |_, _| panic!("recovery must not run"),
        )
        .expect("batch completes");

        assert_eq!(prepared, [1, 2, 3]);
        assert_eq!(executed, [1, 2, 3]);
        assert_eq!(
            outcome.counts,
            BatchCounts {
                total: 3,
                updated: 1,
                skipped: 1,
                failed: 1,
            }
        );
        assert_eq!(progress.len(), 4);
        assert_eq!(progress[3], outcome.counts);
    }

    #[test]
    fn uncertain_outcomes_latch_recovery_and_leave_the_current_person_uncounted() {
        let mut recovered = false;
        let mut later_prepared = false;

        let outcome = run(
            || Ok(((), vec![1, 2])),
            |_| {},
            |(), item| {
                if item == 2 {
                    later_prepared = true;
                }
                Ok(item)
            },
            |(), _| Ok(()),
            |_| Err(TestError::Recover),
            classify,
            |(), _| {
                recovered = true;
                Ok(())
            },
        )
        .expect("recoverable batch stops");

        assert!(recovered);
        assert!(!later_prepared);
        assert_eq!(outcome.counts.processed(), 0);
        assert_eq!(outcome.recovery_error, Some(TestError::Recover));
    }

    #[test]
    fn a_global_failure_stops_without_latching_recovery() {
        let error = run::<(), i32, i32, _>(
            || Ok(((), vec![1, 2])),
            |_| {},
            |(), item| Ok(item),
            |(), _| Ok(()),
            |_| Err(TestError::Stop),
            classify,
            |_, _| panic!("recovery must not run"),
        )
        .err()
        .expect("global failure");

        assert_eq!(error, TestError::Stop);
    }
}
