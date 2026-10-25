//! Native shader compile checklist panel (egui). Display-only; no actions.

pub fn draw_shader_checklist(
    ctx: &egui::Context,
    rows: &[crate::gfx::ShaderLine],
    error: Option<&str>,
) {
    if rows.is_empty() && error.is_none() {
        return;
    }

    egui::Area::new(egui::Id::new("shader_checklist"))
        .anchor(egui::Align2::RIGHT_TOP, [-8.0, 8.0])
        .order(egui::Order::Foreground)
        .show(ctx, |ui| {
            egui::Frame::popup(ui.style()).show(ui, |ui| {
                ui.set_max_width(280.0);
                egui::ScrollArea::vertical()
                    .max_height(400.0)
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
