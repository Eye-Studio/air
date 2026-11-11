use egui_wgpu::ScreenDescriptor;
mod shader_checklist;
pub use shader_checklist::draw_shader_checklist;
use crate::touch::{TouchAffordances, TouchLayout, TouchZone};
use winit::event::WindowEvent;
use winit::window::Window;

fn touch_zone_at(point: [f64; 2], viewport: [f64; 2], ui_obscured: bool) -> Option<TouchZone> {
    let layout = TouchLayout::new(viewport)?;
    if ui_obscured || !point.iter().chain(viewport.iter()).all(|n| n.is_finite())
        || viewport[0] <= 0.0 || viewport[1] <= 0.0
        || point[0] < 0.0 || point[0] > viewport[0]
        || point[1] < layout.start_y || point[1] > layout.end_y
    {
        return None;
    }
    if point[0] < viewport[0] * 0.48 {
        Some(TouchZone::Movement)
    } else if point[0] > viewport[0] * 0.52 {
        Some(TouchZone::Look)
    } else {
        None
    }
}

pub fn gameplay_touch_zone(ctx: &egui::Context, point: [f64; 2], viewport: [f64; 2]) -> Option<TouchZone> {
    let obscured = ctx.layer_id_at(egui::pos2(point[0] as f32, point[1] as f32))
        .is_some_and(|layer| layer.order != egui::Order::Background);
    touch_zone_at(point, viewport, obscured)
}

pub fn draw_touch_controls(ctx: &egui::Context, state: Option<TouchAffordances>) {
    let screen = ctx.screen_rect();
    let Some(layout) = TouchLayout::new([f64::from(screen.width()), f64::from(screen.height())]) else { return; };
    let painter = ctx.layer_painter(egui::LayerId::new(egui::Order::Background, egui::Id::new("touch_intents")));
    let radius = state.map_or(layout.radius as f32, |s| s.movement_radius as f32);
    for (contact, fraction, label) in [
        (state.and_then(|s| s.movement), 0.22, "Ходьба"),
        (state.and_then(|s| s.look), 0.78, "Обзор"),
    ] {
        let origin = contact.map_or(egui::pos2(screen.width() * fraction, layout.center_y as f32),
            |c| egui::pos2(c.origin[0] as f32, c.origin[1] as f32));
        painter.circle_stroke(origin, radius, egui::Stroke::new(1.5, egui::Color32::from_white_alpha(90)));
        if let Some(contact) = contact {
            let dx = contact.position[0] - contact.origin[0];
            let dy = contact.position[1] - contact.origin[1];
            let scale = (f64::from(radius) / dx.hypot(dy).max(1.0)).min(1.0);
            painter.circle_filled(origin + egui::vec2((dx * scale) as f32, (dy * scale) as f32),
                15.0, egui::Color32::from_rgba_unmultiplied(130, 205, 230, 150));
        }
        painter.text(origin + egui::vec2(0.0, radius + 13.0), egui::Align2::CENTER_CENTER,
            label, egui::FontId::proportional(12.0), egui::Color32::from_white_alpha(150));
    }
}

#[cfg(test)]
mod touch_zone_tests {
    use super::*;

    #[test]
    fn touch_zones_reserve_ui_and_match_logical_geometry() {
        assert_eq!(touch_zone_at([80.0, 400.0], [400.0, 800.0], false), Some(TouchZone::Movement));
        assert_eq!(touch_zone_at([320.0, 400.0], [400.0, 800.0], false), Some(TouchZone::Look));
        for (point, obscured) in [([80.0, 400.0], true), ([200.0, 400.0], false),
            ([80.0, 750.0], false), ([80.0, 40.0], false), ([f64::NAN, 400.0], false)] {
            assert_eq!(touch_zone_at(point, [400.0, 800.0], obscured), None);
        }
    }

    #[test]
    fn actual_ui_area_owns_the_touch_start_position() {
        let ctx = egui::Context::default();
        let mut button = egui::Rect::NOTHING;
        for _ in 0..2 {
            let _ = ctx.run(egui::RawInput {
                screen_rect: Some(egui::Rect::from_min_size(egui::Pos2::ZERO, egui::vec2(400.0, 800.0))),
                ..Default::default()
            }, |ctx| {
                egui::Area::new(egui::Id::new("touch_ui_owner"))
                    .fixed_pos(egui::pos2(40.0, 400.0)).show(ctx, |ui| {
                        button = ui.button("Menu").rect;
                    });
            });
        }
        let point = button.center();
        assert_eq!(gameplay_touch_zone(&ctx, [f64::from(point.x), f64::from(point.y)], [400.0, 800.0]), None);
        assert_eq!(gameplay_touch_zone(&ctx, [320.0, 600.0], [400.0, 800.0]), Some(TouchZone::Look));
    }
}

pub struct UiLayer {
    pub ctx: egui::Context,
    winit_state: egui_winit::State,
    renderer: egui_wgpu::Renderer,
}

impl UiLayer {
    pub fn new(
        window: &Window,
        device: &wgpu::Device,
        surface_format: wgpu::TextureFormat,
    ) -> Self {
        let ctx = egui::Context::default();
        install_ground_menu_assets(&ctx);
        let viewport_id = egui::ViewportId::ROOT;
        let winit_state = egui_winit::State::new(
            ctx.clone(),
            viewport_id,
            window,
            Some(window.scale_factor() as f32),
            None,
            None,
        );
        let renderer = egui_wgpu::Renderer::new(device, surface_format, None, 1, false);
        Self {
            ctx,
            winit_state,
            renderer,
        }
    }

    pub fn on_window_event(
        &mut self,
        window: &Window,
        event: &WindowEvent,
    ) -> egui_winit::EventResponse {
        self.winit_state.on_window_event(window, event)
    }

    pub fn render(
        &mut self,
        window: &Window,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        encoder: &mut wgpu::CommandEncoder,
        view: &wgpu::TextureView,
        width: u32,
        height: u32,
        build_ui: impl FnMut(&egui::Context),
    ) {
        let raw_input = self.winit_state.take_egui_input(window);
        let full_output = self.ctx.run(raw_input, build_ui);
        self.winit_state
            .handle_platform_output(window, full_output.platform_output);

        let pixels_per_point = window.scale_factor() as f32;
        let screen_desc = ScreenDescriptor {
            size_in_pixels: [width, height],
            pixels_per_point,
        };

        let clipped = self.ctx.tessellate(full_output.shapes, pixels_per_point);

        for (id, image_delta) in &full_output.textures_delta.set {
            self.renderer
                .update_texture(device, queue, *id, image_delta);
        }

        self.renderer
            .update_buffers(device, queue, encoder, &clipped, &screen_desc);

        {
            let pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("egui-pass"),
                color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                    view,
                    resolve_target: None,
                    ops: wgpu::Operations {
                        load: wgpu::LoadOp::Load,
                        store: wgpu::StoreOp::Store,
                    },
                })],
                depth_stencil_attachment: None,
                occlusion_query_set: None,
                timestamp_writes: None,
            });
            self.renderer
                .render(&mut pass.forget_lifetime(), &clipped, &screen_desc);
        }

        for id in &full_output.textures_delta.free {
            self.renderer.free_texture(id);
        }
    }
}

pub struct UiActions {
    pub lake_weather: Option<[f32; 2]>,
    pub pick_scene: Option<crate::scene::GameSceneKind>,
    pub back_to_menu: bool,
    pub show_settings: bool,
    pub quit: bool,
}

pub fn draw_lake_weather(ctx: &egui::Context, mut weather: [f32; 2], actions: &mut UiActions) {
    egui::Window::new("Озеро · погода")
        .default_pos([390., 130.])
        .resizable(false)
        .show(ctx, |ui| {
            let storm = ui.add(egui::Slider::new(&mut weather[0], 0.0..=1.0).text("Сила шторма"));
            let wind = ui.add(egui::Slider::new(&mut weather[1], 0.0..=50.0).text("Ветер, м/с"));
            if storm.changed() || wind.changed() {
                actions.lake_weather = Some(weather);
            }
        });
}

#[derive(Clone, Default)]
pub struct HudStats {
    pub fps: f32,
    pub speed_kmh: f32,
    pub fov: f32,
    pub exposure: f32,
    pub height_m: f32,
}

// Retained by the UI context, so decoding/uploading the menu art is not frame work.
#[derive(Clone)]
struct GroundMenuArt {
    texture: egui::TextureHandle,
    size: egui::Vec2,
}

fn install_ground_menu_assets(ctx: &egui::Context) {
    let mut fonts = egui::FontDefinitions::default();
    let fallback = fonts.families[&egui::FontFamily::Proportional].clone();
    let assets = crate::platform::assets::discover();
    for (name, file) in [("ground-heading", "oswald.ttf"), ("ground-body", "inter.ttf")] {
        let mut family = fallback.clone();
        match assets.as_ref().map_err(|error| error.clone())
            .and_then(|root| root.read(&format!("assets/ui/ground/{file}"))) {
            Ok(bytes) => {
                fonts.font_data.insert(name.into(), egui::FontData::from_owned(bytes).into());
                family.insert(0, name.into());
            }
            Err(error) => log::error!("Ground menu font: {error}"),
        }
        fonts.families.insert(egui::FontFamily::Name(name.into()), family);
    }
    ctx.set_fonts(fonts);
    let art = (|| -> Result<GroundMenuArt, String> {
        let bytes = assets.as_ref().map_err(|error| error.clone())?
            .read("assets/ui/ground/ground-background.jpg")?;
        let image = image::load_from_memory(&bytes)
            .map_err(|error| format!("Ground menu image: {error}"))?.to_rgba8();
        let size = [image.width() as usize, image.height() as usize];
        let pixels = egui::ColorImage::from_rgba_unmultiplied(size, image.as_raw());
        Ok(GroundMenuArt {
            texture: ctx.load_texture("ground-menu-background", pixels, egui::TextureOptions::LINEAR),
            size: egui::vec2(size[0] as f32, size[1] as f32),
        })
    })();
    match art {
        Ok(art) => ctx.data_mut(|data| data.insert_temp(egui::Id::new("ground-menu-art"), art)),
        Err(error) => log::error!("Ground menu background: {error}"),
    }
}

fn ground_font(size: f32, heading: bool) -> egui::FontId {
    egui::FontId::new(size, egui::FontFamily::Name(
        if heading { "ground-heading" } else { "ground-body" }.into(),
    ))
}

fn ground_menu_item(
    ui: &mut egui::Ui,
    title: &str,
    description: &str,
    width: f32,
    compact: bool,
) -> egui::Response {
    let title_size = if compact { 18.0 } else { 24.0 };
    let text_width = (width - 30.0).max(40.0);
    let title_galley = ui.painter().layout(title.to_uppercase(), ground_font(title_size, true),
        egui::Color32::WHITE, text_width);
    let description_galley = ui.painter().layout(description.into(), ground_font(10.0, false),
        egui::Color32::from_rgb(170, 170, 158), text_width);
    let gap = if description.is_empty() { 0.0 } else { 4.0 };
    let height = (title_galley.size().y + gap + description_galley.size().y + 12.0).max(44.0);
    let (rect, response) = ui.allocate_exact_size(egui::vec2(width, height), egui::Sense::click());
    let active = response.hovered() || response.has_focus() || response.is_pointer_button_down_on();
    let color = if active { egui::Color32::from_rgb(188, 150, 76) }
        else { egui::Color32::from_rgb(214, 213, 203) };
    let text_origin = rect.min + egui::vec2(30.0, 6.0);
    if active {
        ui.painter().line_segment([
            rect.min + egui::vec2(0.0, 6.0 + title_size * 0.65),
            rect.min + egui::vec2(16.0, 6.0 + title_size * 0.65),
        ], egui::Stroke::new(1.0, color));
    }
    let description_origin = text_origin + egui::vec2(0.0, title_galley.size().y + gap);
    ui.painter().galley_with_override_text_color(text_origin, title_galley, color);
    if !description.is_empty() {
        ui.painter().galley(description_origin, description_galley, egui::Color32::WHITE);
    }
    response.widget_info(|| egui::WidgetInfo::labeled(egui::WidgetType::Button, true, title));
    response.on_hover_cursor(egui::CursorIcon::PointingHand)
}

pub fn draw_scene_menu(
    ctx: &egui::Context,
    actions: &mut UiActions,
    _ray_ready: bool,
    _ray_warming: bool,
) {
    let screen = ctx.screen_rect();
    let compact = screen.height() <= 650.0 || screen.width() <= 640.0;
    egui::CentralPanel::default()
        .frame(egui::Frame::NONE.fill(egui::Color32::from_rgb(10, 13, 16)))
        .show(ctx, |ui| {
            let painter = ui.painter();
            if let Some(art) = ctx.data_mut(|data| data.get_temp::<GroundMenuArt>(egui::Id::new("ground-menu-art"))) {
                let scale = (screen.width() / art.size.x).max(screen.height() / art.size.y);
                let visible = screen.size() / (art.size * scale);
                let uv = egui::Rect::from_center_size(egui::pos2(0.5, 0.5), visible);
                painter.image(art.texture.id(), screen, uv, egui::Color32::WHITE);
            }
            // Same left-to-right dark veil as the web menu, preserving the art on the right.
            let mut veil = egui::Mesh::default();
            let left = egui::Color32::from_rgba_unmultiplied(10, 13, 16, 224);
            let right = egui::Color32::from_rgba_unmultiplied(10, 13, 16, 64);
            veil.colored_vertex(screen.left_top(), left);
            veil.colored_vertex(screen.right_top(), right);
            veil.colored_vertex(screen.right_bottom(), right);
            veil.colored_vertex(screen.left_bottom(), left);
            veil.add_triangle(0, 1, 2);
            veil.add_triangle(0, 2, 3);
            painter.add(egui::Shape::mesh(veil));
            let inset = (screen.width() * 0.075).clamp(24.0, 120.0);
            painter.text(screen.right_top() + egui::vec2(-inset, 18.0), egui::Align2::RIGHT_TOP,
                "GROUND / AIR ENGINE", ground_font(10.0, false), egui::Color32::from_rgb(199, 199, 187));
            painter.rect_filled(egui::Rect::from_min_size(
                screen.left_bottom() + egui::vec2(0.0, -36.0), egui::vec2(screen.width(), 36.0)),
                0.0, egui::Color32::from_rgba_unmultiplied(10, 13, 16, 180));
            painter.text(screen.left_bottom() + egui::vec2(inset, -12.0), egui::Align2::LEFT_BOTTOM,
                "Держись за поверхность.", ground_font(12.0, false), egui::Color32::from_rgb(215, 214, 203));
            let content = egui::Rect::from_min_max(
                screen.min + egui::vec2(inset, if compact { 42.0 } else { screen.height() * 0.06 }),
                screen.max - egui::vec2(inset, 44.0),
            );
            ui.scope_builder(egui::UiBuilder::new().max_rect(content), |ui| {
                egui::ScrollArea::vertical().id_salt("ground-scene-list").show(ui, |ui| {
                    let width = ui.available_width().min(620.0);
                    ui.set_max_width(width);
                    ui.spacing_mut().item_spacing.y = if compact { 4.0 } else { 8.0 };
                    ui.label(egui::RichText::new("GROUND").font(ground_font(
                        if compact { 48.0 } else { (screen.width() * 0.065).clamp(50.0, 100.0) }, true))
                        .color(egui::Color32::from_rgb(233, 230, 220)));
                    ui.add_space(if compact { 4.0 } else { 12.0 });
                    ui.add(egui::Label::new(egui::RichText::new(
                        "Выберите место, с которого начнётся ваша история")
                        .font(ground_font(12.0, false)).color(egui::Color32::from_rgb(170, 169, 159)))
                        .wrap());
                    ui.add_space(if compact { 8.0 } else { 20.0 });
                    use crate::scene::GameSceneKind;
                    for (kind, title, description) in [
                        (GameSceneKind::Planet, "Земля", "Домик, шарики и локальный рельеф; снимки планеты NASA 500 м"),
                        (GameSceneKind::Rocket, "Ракета (экспериментальный запуск)", "Запуск с Земли; разделение ступеней ещё в разработке"),
                        (GameSceneKind::Orbit, "Орбита", "Старт внутри стеклянного тора на высоте 200 км"),
                        (GameSceneKind::Lake, "Озеро (в разработке)", "Остров, волны и преломление; каустика и шторм ещё в работе"),
                        (GameSceneKind::LabRoom, "Лабораторный зал", "Помещение с паркетом, штукатуркой и потолочными лампами"),
                        (GameSceneKind::Forest, "Лес (прототип)", "Хвойный лес, прогулка и локальный туман с плавной границей"),
                    ] {
                        if ground_menu_item(ui, title, description, width, compact).clicked() {
                            actions.pick_scene = Some(kind);
                        }
                    }
                    ui.add_space(12.0);
                    if ground_menu_item(ui, "Настройки", "", width, compact).clicked() {
                        actions.show_settings = true;
                    }
                    #[cfg(not(any(target_os = "ios", target_os = "android")))]
                    if ground_menu_item(ui, "Выход", "", width, compact).clicked() {
                        actions.quit = true;
                    }
                });
            });
        });
}

pub fn draw_hud(
    ctx: &egui::Context,
    scene_label: &str,
    mouse_captured: bool,
    settings_open: bool,
    stats: &HudStats,
) {
    egui::Area::new(egui::Id::new("camera_hud"))
        .anchor(egui::Align2::LEFT_TOP, [8.0, 8.0])
        .interactable(false)
        .show(ctx, |ui| {
            egui::Frame::popup(ui.style()).show(ui, |ui| {
                ui.label(format!("Сцена: {scene_label}"));
                ui.label(format!(
                    "FOV {:.0}° | Exp {:.2} | H {:.2} m",
                    stats.fov, stats.exposure, stats.height_m
                ));
                ui.label(format!(
                    "Speed {:.1} km/h | FPS {:.0}",
                    stats.speed_kmh, stats.fps
                ));
                ui.label(if mouse_captured {
                    "Мышь захвачена — Esc отпустит"
                } else {
                    "ЛКМ — захват | Tab — настройки | M — меню"
                });
                if settings_open {
                    ui.colored_label(egui::Color32::YELLOW, "Настройки (Tab)");
                }
            });
        });

    egui::Area::new(egui::Id::new("fps_hud"))
        .anchor(egui::Align2::RIGHT_TOP, [-8.0, 8.0])
        .interactable(false)
        .show(ctx, |ui| {
            egui::Frame::popup(ui.style()).show(ui, |ui| {
                ui.label(format!("Present {:.0} FPS", stats.fps));
                ui.label("Ray trace (wgpu native)");
            });
        });
}

pub fn draw_settings(
    ctx: &egui::Context,
    settings: &mut crate::settings::Settings,
    actions: &mut UiActions,
    open: &mut bool,
) {
    egui::Window::new("Настройки")
        .open(open)
        .default_width(360.0)
        .default_height(520.0)
        .show(ctx, |ui| {
            egui::ScrollArea::vertical().show(ui, |ui| {
                ui.heading("Метод рендера");
                ui.horizontal(|ui| {
                    ui.selectable_value(&mut settings.render_solver, crate::settings::RenderSolver::Ray, "Ray: прямой свет");
                    ui.selectable_value(&mut settings.render_solver, crate::settings::RenderSolver::Path, "Path: непрямой свет");
                });
                if settings.render_solver == crate::settings::RenderSolver::Path {
                    ui.label("Экспериментальный: 4 вторичных луча, непрозрачные поверхности до 80 м, без линейных ламп. Может снизить FPS.");
                    ui.label("Проход готовится в фоне; состояние indirect видно в списке шейдеров справа.");
                }
                ui.separator();
                ui.heading("Камера");
                ui.add(egui::Slider::new(&mut settings.fov, 25.0..=150.0).text("FOV"));
                ui.add(
                    egui::Slider::new(&mut settings.aperture, 0.0..=0.25).text("Aperture (DOF)"),
                );
                ui.add(egui::Slider::new(&mut settings.focus_dist, 0.5..=80.0).text("Focus dist"));
                ui.checkbox(&mut settings.show_crosshair, "Crosshair");

                ui.separator();
                ui.heading("FX / Post");
                ui.add_enabled(
                    settings.render_solver != crate::settings::RenderSolver::Path,
                    egui::Checkbox::new(
                        &mut settings.frame_generation,
                        "Промежуточные кадры (репроекция)",
                    ),
                )
                .on_hover_text("Приближённо сдвигает всё изображение по движению камеры. Возможны артефакты на краях и при движении объектов.")
                .on_disabled_hover_text("Недоступно для Path. Репроекция приближённо сдвигает всё изображение по движению камеры; возможны артефакты на краях и при движении объектов.");
                ui.add(
                    egui::Slider::new(&mut settings.temporal_blend, 0.0..=0.9)
                        .text("Temporal blend")
                        .suffix("%")
                        .custom_formatter(|v, _| format!("{:.0}", v * 100.0)),
                );
                ui.add(
                    egui::Slider::new(&mut settings.motion_blur, 0.0..=1.0)
                        .text("Motion blur")
                        .suffix("%")
                        .custom_formatter(|v, _| format!("{:.0}", v * 100.0)),
                );
                ui.add(egui::Slider::new(&mut settings.glow_strength, 0.0..=1.0).text("Glow"));
                ui.checkbox(&mut settings.enable_lens_ghosts, "Lens ghosts");
                ui.checkbox(&mut settings.enable_lens_streak, "Lens streak");
                ui.add(
                    egui::Slider::new(&mut settings.compute_sharpness, 0.0..=1.0).text("Sharpen"),
                );
                ui.add(egui::Slider::new(&mut settings.exposure, 0.1..=3.0).text("Exposure"));
                ui.horizontal(|ui| {
                    ui.label("DOF mode");
                    ui.selectable_value(&mut settings.dof_mode, 0.0, "Off");
                    ui.selectable_value(&mut settings.dof_mode, 1.0, "Multiply");
                    ui.selectable_value(&mut settings.dof_mode, 2.0, "Noise");
                    ui.selectable_value(&mut settings.dof_mode, 3.0, "Smooth");
                });
                ui.checkbox(&mut settings.dof_noise_resample, "DOF noise resample");
                ui.checkbox(&mut settings.enable_aa, "Post AA (4x)");

                ui.separator();
                ui.heading("Свет / атмосфера");
                ui.checkbox(&mut settings.enable_sun, "Солнце");
                ui.add(
                    egui::Slider::new(&mut settings.sun_intensity, 0.0..=80.0)
                        .text("Sun intensity"),
                );
                ui.checkbox(&mut settings.enable_atmosphere, "Атмосфера");
                ui.add(
                    egui::Slider::new(&mut settings.atmosphere_density, 0.0..=2.0)
                        .text("Плотность атмосферы"),
                );
                let mut thickness_percent = settings.atmosphere_thickness * 100.0;
                if ui
                    .add(
                        egui::Slider::new(&mut thickness_percent, 10.0..=200.0)
                            .text("Толщина атмосферы")
                            .suffix("%"),
                    )
                    .changed()
                {
                    settings.atmosphere_thickness = thickness_percent / 100.0;
                }

                ui.separator();
                ui.heading("Рендер");
                ui.checkbox(&mut settings.enable_reflections, "Отражения");
                ui.checkbox(&mut settings.enable_smart_reflections, "Smart reflections");
                ui.checkbox(&mut settings.enable_shadows, "Тени");
                ui.horizontal(|ui| {
                    ui.label("Shadows");
                    ui.selectable_value(&mut settings.shadow_method, 1.0, "Hard");
                    ui.selectable_value(&mut settings.shadow_method, 2.0, "Multi");
                    ui.selectable_value(&mut settings.shadow_method, 3.0, "Analytic");
                });
                ui.add(
                    egui::Slider::new(&mut settings.reflection_max_dist, 30.0..=400.0)
                        .text("Reflection dist"),
                );

                ui.separator();
                if ui.button("← В меню сцен").clicked() {
                    actions.back_to_menu = true;
                }
            });
        });
}

pub fn draw_loading(ctx: &egui::Context, elapsed_secs: f32, error: Option<&str>, actions: &mut UiActions) {
    egui::CentralPanel::default().show(ctx, |ui| {
        ui.vertical_centered(|ui| {
            ui.add_space(80.0);
            ui.heading("Подготовка базовой сцены…");
            ui.add_space(12.0);
            if let Some(err) = error {
                ui.colored_label(egui::Color32::LIGHT_RED, err);
                ui.label("Esc — вернуться в меню");
            } else {
                ui.spinner();
                ui.add_space(8.0);
                ui.label(format!(
                    "Прошло {:.0} с — состояние стадий показано справа",
                    elapsed_secs
                ));
                ui.label("Esc — в меню (уже начатую компиляцию драйвера прервать нельзя)");
            }
            if ui.button("В меню").clicked() {
                actions.back_to_menu = true;
            }
        });
    });
}

pub fn draw_play_overlay(ctx: &egui::Context, actions: &mut UiActions) {
    egui::Area::new(egui::Id::new("play_controls"))
        .anchor(egui::Align2::RIGHT_BOTTOM, [-8.0, -8.0])
        .show(ctx, |ui| {
            ui.horizontal(|ui| {
                if ui.button("Меню (M)").clicked() {
                    actions.back_to_menu = true;
                }
                if ui.button("Выход").clicked() {
                    actions.quit = true;
                }
            });
        });
}
