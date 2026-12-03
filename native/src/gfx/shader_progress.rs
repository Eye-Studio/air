use std::{
    sync::{Arc, Mutex},
    time::Instant,
};

#[derive(Clone, Debug)]
pub struct ShaderLine {
    pub id: String,
    pub state: String,
    pub milliseconds: Option<f64>,
}
struct Entry {
    id: String,
    state: &'static str,
    started: Option<Instant>,
    milliseconds: Option<f64>,
}
#[derive(Clone, Default)]
pub struct ShaderProgress(Arc<Mutex<Vec<Entry>>>);
impl ShaderProgress {
    pub fn queue(&self, id: &str) {
        let mut rows = self.0.lock().unwrap_or_else(|e| e.into_inner());
        if !rows.iter().any(|r| r.id == id) {
            rows.push(Entry {
                id: id.into(),
                state: "waiting",
                started: None,
                milliseconds: None,
            });
        }
    }
    pub fn start(&self, id: &str) {
        self.queue(id);
        let mut rows = self.0.lock().unwrap_or_else(|e| e.into_inner());
        let row = rows.iter_mut().find(|r| r.id == id).unwrap();
        row.state = "compiling";
        row.started = Some(Instant::now());
        row.milliseconds = None;
        drop(rows);
        log::debug!("shader-stage id={id} state=compiling");
    }
    pub fn ready(&self, id: &str) {
        self.finish(id, "ready");
    }
    pub fn failed(&self, id: &str) {
        self.finish(id, "failed");
    }
    fn finish(&self, id: &str, state: &'static str) {
        self.queue(id);
        let mut rows = self.0.lock().unwrap_or_else(|e| e.into_inner());
        let row = rows.iter_mut().find(|r| r.id == id).unwrap();
        row.milliseconds = row.started.map(|t| t.elapsed().as_secs_f64() * 1000.0);
        row.started = None;
        row.state = state;
        let milliseconds = row.milliseconds;
        drop(rows);
        log::debug!("shader-stage id={id} state={state} elapsed-ms={milliseconds:?}");
    }
    pub fn rows(&self) -> Vec<ShaderLine> {
        self.0
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .iter()
            .map(|r| ShaderLine {
                id: r.id.clone(),
                state: r.state.into(),
                milliseconds: r
                    .started
                    .map(|t| t.elapsed().as_secs_f64() * 1000.0)
                    .or(r.milliseconds),
            })
            .collect()
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn ready_timing_remains_after_completion() {
        let p = ShaderProgress::default();
        p.start("directPrepare");
        p.ready("directPrepare");
        let a = p.rows();
        let b = p.rows();
        assert_eq!(a[0].state, "ready");
        assert!(a[0].milliseconds.is_some());
        assert_eq!(a[0].milliseconds, b[0].milliseconds);
        p.queue("directPrepare");
        assert_eq!(p.rows().len(), 1);
    }
}
