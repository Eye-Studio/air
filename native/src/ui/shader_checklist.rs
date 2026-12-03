//! Native shader compile checklist panel (egui). Display-only; no actions.

pub fn draw_shader_checklist(
    ctx: &egui::Context,
    rows: &[crate::gfx::ShaderLine],
    error: Option<&str>,
) {
    if rows.is_empty() && error.is_none() {
        return;
    }
    let max_height = (ctx.screen_rect().height() - 32.0).clamp(1.0, 400.0);

    egui::Area::new(egui::Id::new("shader_checklist"))
        .anchor(egui::Align2::RIGHT_TOP, [-8.0, 8.0])
        .order(egui::Order::Foreground)
        .show(ctx, |ui| {
            egui::Frame::popup(ui.style()).show(ui, |ui| {
                ui.set_max_width(280.0);
                // Area remembers its previous size; release the old vertical
                // constraint before ScrollArea measures newly queued stages.
                ui.set_max_height(max_height);
                egui::ScrollArea::vertical()
                    .max_height(max_height)
                    .show(ui, |ui| {
                        ui.set_max_width(280.0);
                        if let Some(err) = error {
                            ui.add(
                                egui::Label::new(
                                    egui::RichText::new(err).color(egui::Color32::LIGHT_RED),
                                )
                                .wrap(),
                            );
                        }
                        for row in rows {
                            let marker = match row.state.as_str() {
                                "ready" => "[OK]",
                                "compiling" => "[..]",
                                "waiting" => "[  ]",
                                "cancelled" => "[-]",
                                "failed" => "[X]",
                                other => other,
                            };
                            let color = match row.state.as_str() {
                                "ready" => egui::Color32::LIGHT_GREEN,
                                "compiling" => egui::Color32::YELLOW,
                                "waiting" | "cancelled" => egui::Color32::GRAY,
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
            });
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
            for _ in 0..3 {
                let _ = ctx.run(
                    egui::RawInput {
                        screen_rect: Some(egui::Rect::from_min_size(
                            egui::Pos2::ZERO,
                            egui::vec2(1280., 800.),
                        )),
                        ..Default::default()
                    },
                    |ctx| draw_shader_checklist(ctx, rows, None),
                );
            }
            ctx.memory(|m| m.area_rect(egui::Id::new("shader_checklist")))
                .unwrap()
                .height()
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
}
