//! Frame-boundary global relief publication. Ordinary frames do not call this yet.
use super::global_relief::{GlobalReliefStorage, PreparedRelief, ReliefSnapshot};
use crate::scene::GameSceneKind;
use crate::world::relief_packet::GlobalReliefPacket;
use std::collections::HashMap;
use std::sync::Arc;

#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct ReliefLiveContext {
    pub scene: GameSceneKind,
    pub body_radius: f64,
    /// Distinct for each scene activation, including reentry with the same kind/radius.
    pub scene_activation: u64,
}

#[derive(Clone)]
pub(crate) struct ReliefGenerationRequest {
    pub generation: u64,
    pub scene: GameSceneKind,
    pub body_radius: f64,
    pub scene_activation: u64,
    pub packet: Option<Arc<GlobalReliefPacket>>,
}

#[derive(Clone)]
pub(crate) struct ReliefFramePublication {
    pub snapshot: ReliefSnapshot,
    pub invalidated_dispatch_slots: Vec<u32>,
}

struct StagedRelief {
    request: ReliefGenerationRequest,
    prepared: PreparedRelief,
}

pub(crate) struct NativeReliefGenerationTransaction {
    storage: GlobalReliefStorage,
    last_committed_request: u64,
    staged: Option<StagedRelief>,
    dispatch_bindings: HashMap<u32, u64>,
}

pub(crate) fn validate_request_generation(
    request: u64,
    last_committed: u64,
) -> Result<(), String> {
    if request == 0 {
        return Err("Relief request generation must be positive".into());
    }
    if request <= last_committed {
        return Err("Relief request generation is stale".into());
    }
    Ok(())
}

pub(crate) fn validate_stage_request(
    request_generation: u64,
    last_committed: u64,
    staged_generation: Option<u64>,
) -> Result<(), String> {
    validate_request_generation(request_generation, last_committed)?;
    if staged_generation.is_some_and(|staged| request_generation <= staged) {
        return Err("Relief request generation is stale".into());
    }
    Ok(())
}

pub(crate) fn validate_live_context(
    live: ReliefLiveContext,
    staged: &ReliefGenerationRequest,
) -> Result<(), String> {
    if live.scene_activation == 0 {
        return Err("Relief publication scene activation must be positive".into());
    }
    if live.scene_activation != staged.scene_activation {
        return Err("Relief publication scene activation mismatch".into());
    }
    if live.scene != staged.scene {
        return Err("Relief publication scene mismatch".into());
    }
    if live.body_radius != staged.body_radius {
        return Err("Relief publication body mismatch".into());
    }
    if !live.body_radius.is_finite() {
        return Err("Relief publication body is nonfinite".into());
    }
    Ok(())
}

pub(crate) fn dispatch_slots_with_stale_binding(
    bindings: &HashMap<u32, u64>,
    previous_binding_epoch: u64,
    next_binding_epoch: u64,
) -> Vec<u32> {
    if previous_binding_epoch == next_binding_epoch {
        return Vec::new();
    }
    let mut slots: Vec<u32> = bindings
        .iter()
        .filter(|(_, epoch)| **epoch == previous_binding_epoch)
        .map(|(slot, _)| *slot)
        .collect();
    slots.sort_unstable();
    slots
}

impl NativeReliefGenerationTransaction {
    pub(crate) fn new(device: &wgpu::Device, body_radius: f64) -> Result<Self, String> {
        Ok(Self {
            storage: GlobalReliefStorage::new(device, body_radius)?,
            last_committed_request: 0,
            staged: None,
            dispatch_bindings: HashMap::new(),
        })
    }

    pub(crate) fn from_storage(storage: GlobalReliefStorage) -> Self {
        Self {
            storage,
            last_committed_request: 0,
            staged: None,
            dispatch_bindings: HashMap::new(),
        })
    }

    pub(crate) fn snapshot(&self) -> ReliefSnapshot {
        self.storage.snapshot()
    }

    pub(crate) fn last_committed_request_generation(&self) -> u64 {
        self.last_committed_request
    }

    pub(crate) fn has_staged_request(&self) -> bool {
        self.staged.is_some()
    }

    pub(crate) fn staged_request_generation(&self) -> Option<u64> {
        self.staged.as_ref().map(|staged| staged.request.generation)
    }

    pub(crate) fn record_dispatch_binding(&mut self, slot: u32, snapshot: &ReliefSnapshot) {
        self.dispatch_bindings
            .insert(slot, snapshot.binding_epoch);
    }

    pub(crate) fn stage(
        &mut self,
        device: &wgpu::Device,
        request: ReliefGenerationRequest,
    ) -> Result<(), String> {
        validate_stage_request(
            request.generation,
            self.last_committed_request,
            self.staged_request_generation(),
        )?;
        if request.scene_activation == 0 {
            return Err("Relief request scene activation must be positive".into());
        }
        let prepared = self.storage.prepare(device, request.packet.clone())?;
        self.staged = Some(StagedRelief { request, prepared });
        Ok(())
    }

    pub(crate) fn publish_frame_boundary(
        &mut self,
        live: ReliefLiveContext,
    ) -> Result<ReliefFramePublication, String> {
        let Some(staged) = self.staged.take() else {
            return Err("Relief generation has nothing staged".into());
        };
        let prepared = staged.prepared;
        let request = staged.request;

        if let Err(error) = validate_live_context(live, &request) {
            return Err(error);
        }
        if request.generation <= self.last_committed_request {
            return Err("Relief request generation is stale".into());
        }

        let previous = self.storage.snapshot();
        let previous_epoch = previous.binding_epoch;

        self.storage.commit(prepared)?;

        let snapshot = self.storage.snapshot();
        self.last_committed_request = request.generation;

        let invalidated_dispatch_slots = dispatch_slots_with_stale_binding(
            &self.dispatch_bindings,
            previous_epoch,
            snapshot.binding_epoch,
        );
        for slot in &invalidated_dispatch_slots {
            self.dispatch_bindings.remove(slot);
        }

        Ok(ReliefFramePublication {
            snapshot,
            invalidated_dispatch_slots,
        })
    }

    pub(crate) fn discard_staged(&mut self) {
        self.staged = None;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::world::relief_packet::MIN_BODY_RADIUS_M;

    #[test]
    fn request_generation_must_strictly_increase() {
        assert!(validate_request_generation(1, 0).is_ok());
        assert!(validate_request_generation(2, 1).is_ok());
        assert!(validate_request_generation(1, 1).is_err());
        assert!(validate_request_generation(0, 0).is_err());
    }

    #[test]
    fn staging_rejects_older_or_equal_request_while_newer_is_staged() {
        assert!(validate_stage_request(2, 0, Some(3)).is_err());
        assert!(validate_stage_request(3, 0, Some(3)).is_err());
        assert!(validate_stage_request(4, 0, Some(3)).is_ok());
        assert!(validate_stage_request(1, 0, None).is_ok());
        assert!(validate_stage_request(2, 1, Some(4)).is_err());
        assert!(validate_stage_request(5, 1, Some(4)).is_ok());
    }

    #[test]
    fn live_context_requires_matching_scene_activation() {
        let staged = ReliefGenerationRequest {
            generation: 1,
            scene: GameSceneKind::Orbit,
            body_radius: MIN_BODY_RADIUS_M,
            scene_activation: 7,
            packet: None,
        };
        let ok = ReliefLiveContext {
            scene: GameSceneKind::Orbit,
            body_radius: MIN_BODY_RADIUS_M,
            scene_activation: 7,
        };
        let reentry_same_scene = ReliefLiveContext {
            scene: GameSceneKind::Orbit,
            body_radius: MIN_BODY_RADIUS_M,
            scene_activation: 8,
        };
        let bad_scene = ReliefLiveContext {
            scene: GameSceneKind::Planet,
            body_radius: MIN_BODY_RADIUS_M,
            scene_activation: 7,
        };
        let bad_body = ReliefLiveContext {
            scene: GameSceneKind::Orbit,
            body_radius: MIN_BODY_RADIUS_M + 1.0,
            scene_activation: 7,
        };
        let zero_activation = ReliefLiveContext {
            scene: GameSceneKind::Orbit,
            body_radius: MIN_BODY_RADIUS_M,
            scene_activation: 0,
        };
        assert!(validate_live_context(ok, &staged).is_ok());
        assert!(validate_live_context(reentry_same_scene, &staged).is_err());
        assert!(validate_live_context(bad_scene, &staged).is_err());
        assert!(validate_live_context(bad_body, &staged).is_err());
        assert!(validate_live_context(zero_activation, &staged).is_err());
    }

    #[test]
    fn invalidation_targets_only_slots_bound_to_replaced_binding_epoch() {
        let previous = 11u64;
        let next = 22u64;
        let mut bindings = HashMap::from([(0, previous), (1, next), (2, previous), (3, 99u64)]);
        assert_eq!(
            dispatch_slots_with_stale_binding(&bindings, previous, next),
            vec![0, 2]
        );
        assert!(dispatch_slots_with_stale_binding(&bindings, previous, previous).is_empty());
        bindings.insert(4, previous);
        assert_eq!(
            dispatch_slots_with_stale_binding(&bindings, previous, next),
            vec![0, 2, 4]
        );
    }
}