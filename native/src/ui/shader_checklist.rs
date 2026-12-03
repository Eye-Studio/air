//! Native shader compile checklist panel (egui).

const EXPANDED_ID: &str = "shader_checklist_expanded";
const ATTENTION_ID: &str = "shader_checklist_had_attention";

pub fn draw_shader_checklist(
    ctx: &egui::Context,
    rows: &[crate::gfx::ShaderLine],
    error: Option<&str>,
) {
    if rows.is_empty() && error.is_none() {
        return;
    }
    let screen = ctx.screen_rect();
    let narrow_portrait = is_narrow_portrait(screen);
    let attention = rows_need_attention(rows, error);
    if narrow_portrait {
        sync_compact_state(ctx, attention);
    }
    let all_ready = !rows.is_empty() && rows.iter().all(|r| r.state == "ready");
    let compact_summary =
        narrow_portrait && !attention && all_ready && error.is_none();
    let expanded = ctx.data(|d| d.get_temp::<bool>(egui::Id::new(EXPANDED_ID)).unwrap_or(false));
    let max_width = if narrow_portrait { 240.0 } else { 280.0 };
    let max_height = checklist_max_height(screen, narrow_portrait);

    egui::Area::new(egui::Id::new("shader_checklist"))
        .anchor(egui::Align2::RIGHT_TOP, [-8.0, 8.0])
        .order(egui::Order::Foreground)
        .show(ctx, |ui| {
            egui::Frame::popup(ui.style()).show(ui, |ui| {
                ui.set_max_width(max_width);
                if compact_summary && !expanded {
                    draw_compact_summary(ui, rows.len());
                    return;
                }
                ui.set_max_height(max_height);
                if compact_summary && expanded {
                    if ui
                        .push_id("shader_checklist_collapse", |ui| {
                            ui.add(egui::Button::new("Скрыть шейдеры").small())
                        })
                        .inner
                        .clicked()
                    {
                        ctx.data_mut(|d| d.insert_temp(egui::Id::new(EXPANDED_ID), false));
                    }
                }
                draw_shader_rows(ui, rows, error, max_width, max_height);
            });
        });
}

fn is_narrow_portrait(screen: egui::Rect) -> bool {
    screen.height() > screen.width()
}

fn rows_need_attention(rows: &[crate::gfx::ShaderLine], error: Option<&str>) -> bool {
    error.is_some()
        || rows
            .iter()
            .any(|r| matches!(r.state.as_str(), "compiling" | "waiting" | "failed"))
}

fn sync_compact_state(ctx: &egui::Context, attention: bool) {
    let prev = ctx.data(|d| d.get_temp::<bool>(egui::Id::new(ATTENTION_ID)));
    if prev == Some(true) && !attention {
        ctx.data_mut(|d| d.insert_temp(egui::Id::new(EXPANDED_ID), false));
    }
    ctx.data_mut(|d| d.insert_temp(egui::Id::new(ATTENTION_ID), attention));
}

fn checklist_max_height(screen: egui::Rect, narrow_portrait: bool) -> f32 {
    if narrow_portrait {
        (screen.height() - 32.0).clamp(1.0, 160.0)
    } else {
        (screen.height() - 32.0).clamp(1.0, 400.0)
    }
}

fn draw_compact_summary(ui: &mut egui::Ui, ready_count: usize) {
    let summary = format!("[OK] Шейдеры готовы ({ready_count})");
    let button = egui::Button::new(
        egui::RichText::new(summary).color(egui::Color32::LIGHT_GREEN),
    );
    if ui.push_id("shader_checklist_toggle", |ui| ui.add(button)).inner.clicked() {
        ui.ctx().data_mut(|d| d.insert_temp(egui::Id::new(EXPANDED_ID), true));
    }
}

fn draw_shader_rows(
    ui: &mut egui::Ui,
    rows: &[crate::gfx::ShaderLine],
    error: Option<&str>,
    max_width: f32,
    max_height: f32,
) {
    egui::ScrollArea::vertical()
        .max_height(max_height)
        .show(ui, |ui| {
            ui.set_max_width(max_width);
            if let Some(err) = error {
                ui.add(
                    egui::Label::new(egui::RichText::new(err).color(egui::Color32::LIGHT_RED))
                        .wrap(),
                );
            }
            for row in rows {
                let marker = match row.state.as_str() {
                    "ready" => "[OK]",
                    "compiling" => "[..]",
                    "waiting" => "[  ]",
                    "failed" => "[X]",
                    other => other,
                };
                let color = match row.state.as_str() {
                    "ready" => egui::Color32::LIGHT_GREEN,
                    "compiling" => egui::Color32::YELLOW,
                    "waiting" => egui::Color32::GRAY,
                    "failed" => egui::Color32::LIGHT_RED,
                    _ => egui::Color32::WHITE,
                };
                let timing = row.milliseconds.map(format_duration).unwrap_or_default();
                let line = if timing.is_empty() {
                    format!("{marker} {}", row.id)
                } else {
                    format!("{marker} {}  {timing}", row.id)
                };
                ui.colored_label(color, line);
            }
        });
}

fn format_duration(ms: f64) -> String {
    if ms >= 1000.0 {
        format!("{:.2} s", ms / 1000.0)
    } else {
        format!("{:.1} ms", ms)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_rows(state: &str, count: usize) -> Vec<crate::gfx::ShaderLine> {
        (0..count)
            .map(|i| crate::gfx::ShaderLine {
                id: format!("stage{i}"),
                state: state.into(),
                milliseconds: if state == "ready" {
                    Some(12.0)
                } else {
                    None
                },
            })
            .collect()
    }

    fn area_height(ctx: &egui::Context) -> f32 {
        ctx.memory(|m| m.area_rect(egui::Id::new("shader_checklist")))
            .unwrap()
            .height()
    }

    fn run_frame(ctx: &egui::Context, size: (f32, f32), rows: &[crate::gfx::ShaderLine]) {
        for _ in 0..2 {
            let _ = ctx.run(
                egui::RawInput {
                    screen_rect: Some(egui::Rect::from_min_size(
                        egui::Pos2::ZERO,
                        egui::vec2(size.0, size.1),
                    )),
                    ..Default::default()
                },
                |ctx| draw_shader_checklist(ctx, rows, None),
            );
        }
    }

    fn click_area(ctx: &egui::Context, size: (f32, f32), rows: &[crate::gfx::ShaderLine]) {
        let rect = {
            run_frame(ctx, size, rows);
            ctx.memory(|m| m.area_rect(egui::Id::new("shader_checklist")))
                .expect("shader checklist area")
        };
        let pos = rect.center();
        for pressed in [true, false] {
            let _ = ctx.run(
                egui::RawInput {
                    screen_rect: Some(egui::Rect::from_min_size(
                        egui::Pos2::ZERO,
                        egui::vec2(size.0, size.1),
                    )),
                    events: vec![
                        egui::Event::PointerMoved(pos),
                        egui::Event::PointerButton {
                            pos,
                            button: egui::PointerButton::Primary,
                            pressed,
                            modifiers: egui::Modifiers::NONE,
                        },
                    ],
                    ..Default::default()
                },
                |ctx| draw_shader_checklist(ctx, rows, None),
            );
        }
    }

    #[test]
    fn checklist_grows_when_optional_rows_arrive() {
        let ctx = egui::Context::default();
        let mut rows: Vec<_> = (0..10)
            .map(|i| crate::gfx::ShaderLine {
                id: format!("base{i}"),
                state: "ready".into(),
                milliseconds: Some(12.0),
            })
            .collect();
        let render = |rows: &[crate::gfx::ShaderLine]| {
            run_frame(&ctx, (1280.0, 800.0), rows);
            area_height(&ctx)
        };
        let base_height = render(&rows);
        rows.extend((0..10).map(|i| crate::gfx::ShaderLine {
            id: format!("reflection{i}"),
            state: "waiting".into(),
            milliseconds: None,
        }));
        let expanded = render(&rows);
        assert!(
            expanded > base_height + 50.,
            "checklist remained clipped: {base_height} -> {expanded}"
        );
        assert!(
            expanded <= 430.,
            "checklist exceeded its bounded height: {expanded}"
        );
        rows.extend((0..60).map(|i| crate::gfx::ShaderLine {
            id: format!("extra{i}"),
            state: "waiting".into(),
            milliseconds: None,
        }));
        assert!(
            render(&rows) <= 430.,
            "long checklist must retain a bounded scroll viewport"
        );
    }

    #[test]
    fn portrait_all_ready_uses_compact_summary() {
        let ctx = egui::Context::default();
        let rows = sample_rows("ready", 16);
        run_frame(&ctx, (1080.0, 2400.0), &rows);
        let height = area_height(&ctx);
        assert!(
            height < 60.0,
            "portrait ready checklist should collapse to a summary, height={height}"
        );
        assert!(is_narrow_portrait(egui::Rect::from_min_size(
            egui::Pos2::ZERO,
            egui::vec2(1080.0, 2400.0)
        )));
    }

    #[test]
    fn portrait_pending_keeps_full_checklist() {
        let ctx = egui::Context::default();
        let rows = sample_rows("waiting", 8);
        run_frame(&ctx, (1080.0, 2400.0), &rows);
        let height = area_height(&ctx);
        assert!(
            height > 80.0,
            "pending portrait rows must stay visible, height={height}"
        );
        let bounded = checklist_max_height(
            egui::Rect::from_min_size(egui::Pos2::ZERO, egui::vec2(1080.0, 2400.0)),
            true,
        );
        assert!(height <= bounded + 40.0, "portrait list must stay bounded");
    }

    #[test]
    fn portrait_failed_keeps_full_checklist() {
        let ctx = egui::Context::default();
        let mut rows = sample_rows("ready", 4);
        rows.push(crate::gfx::ShaderLine {
            id: "glass".into(),
            state: "failed".into(),
            milliseconds: Some(3.0),
        });
        run_frame(&ctx, (1080.0, 2400.0), &rows);
        assert!(
            area_height(&ctx) > 60.0,
            "failed stage must not collapse to summary-only"
        );
    }

    #[test]
    fn portrait_toggle_expands_ready_summary() {
        let ctx = egui::Context::default();
        let rows = sample_rows("ready", 12);
        run_frame(&ctx, (1080.0, 2400.0), &rows);
        let compact = area_height(&ctx);
        click_area(&ctx, (1080.0, 2400.0), &rows);
        run_frame(&ctx, (1080.0, 2400.0), &rows);
        let expanded = area_height(&ctx);
        assert!(
            expanded > compact + 40.0,
            "tap should expand retained rows: {compact} -> {expanded}"
        );
        assert!(
            expanded <= checklist_max_height(
                egui::Rect::from_min_size(egui::Pos2::ZERO, egui::vec2(1080.0, 2400.0)),
                true,
            ) + 50.0
        );
    }
}
