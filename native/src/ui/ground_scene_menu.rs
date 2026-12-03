//! GROUND scene menu: web `/ground/` card inventory and copy authority (`index.html`),
//! native-only warmup/quit wiring. Not shipped parity; see `skills/air-world-scenes/SKILL.md`.
//!
//! ## Theme lifecycle (per [`egui::Context`])
//! - One [`GroundTheme`] per context: temp slot `theme_storage()` / `ground_menu_theme`.
//! - [`prepare_theme`] / [`prepare_theme_with_root`] must run **before** `Context::run` /
//!   `begin_pass` (egui activates `set_fonts` only at the next pass start). [`super::UiLayer`]
//!   wires this from its constructor and prepass seam.
//! - Load fonts/background **outside** `Context::data_mut` so `set_fonts` never nests the data lock.
//! - Missing/corrupt font files: named families stay registered against egui proportional defaults;
//!   gradient backdrop still paints. Not process-global.
//! - Ownership follows [`super::UiLayer::ctx`]; each isolated `Context::default()` (tests) gets its own theme.

use super::UiActions;
use crate::scene::GameSceneKind;
use egui::{
    Color32, Context, FontData, FontDefinitions, FontFamily, FontId, Id, Margin, Pos2, RichText,
    Sense, Stroke, TextureOptions, Vec2,
};
use std::path::Path;
use std::sync::Arc;

/// Context temp-data key for [`GroundTheme`]; not process-global. Runtime `Id::new` (egui 0.31).
fn theme_storage() -> Id {
    Id::new("ground_menu_theme")
}

// Authoritative browser tokens: `styles.css` `#sceneMenu` and `.sceneMenu__*`.
pub const GROUND_GOLD: Color32 = Color32::from_rgb(0xbc, 0x96, 0x4c);
const GROUND_HEADING: Color32 = Color32::from_rgb(0xe9, 0xe6, 0xdc);
const GROUND_SUB: Color32 = Color32::from_rgb(0xaa, 0xa9, 0x9f);
const GROUND_CARD: Color32 = Color32::from_rgb(0xd6, 0xd5, 0xcb);
const GROUND_DESC: Color32 = Color32::from_rgb(0x96, 0x98, 0x8f);
const GROUND_EDITION: Color32 = Color32::from_rgb(0xc7, 0xc7, 0xbb);
const GROUND_TAGLINE: Color32 = Color32::from_rgb(0xd7, 0xd6, 0xcb);

const FONT_HEADING: &str = "ground_condensed";
const FONT_BODY: &str = "ground_inter";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct GroundSceneCard {
    pub web_id: &'static str,
    pub kind: Option<GameSceneKind>,
    pub title: &'static str,
    pub description: &'static str,
}

/// Same order and Russian copy as `index.html` `#sceneMenu` scene cards.
pub const GROUND_SCENE_CARDS: &[GroundSceneCard] = &[
    GroundSceneCard {
        web_id: "earth",
        kind: Some(GameSceneKind::Planet),
        title: "Земля",
        description: "Домик, шарики и локальный рельеф; снимки планеты NASA 500 м",
    },
    GroundSceneCard {
        web_id: "rocket",
        kind: Some(GameSceneKind::Rocket),
        title: "Ракета (экспериментальный запуск)",
        description: "Запуск с Земли; разделение ступеней ещё в разработке",
    },
    GroundSceneCard {
        web_id: "orbit",
        kind: Some(GameSceneKind::Orbit),
        title: "Орбита",
        description: "Старт внутри стеклянного тора на высоте 200 км",
    },
    GroundSceneCard {
        web_id: "lake",
        kind: Some(GameSceneKind::Lake),
        title: "Озеро (в разработке)",
        description: "Остров, волны и преломление; каустика и шторм ещё в работе",
    },
    GroundSceneCard {
        web_id: "lab-room",
        kind: Some(GameSceneKind::LabRoom),
        title: "Лабораторный зал",
        description: "Помещение с паркетом, штукатуркой и потолочными лампами",
    },
    GroundSceneCard {
        web_id: "forest",
        kind: Some(GameSceneKind::Forest),
        title: "Лес (прототип)",
        description: "Хвойный лес, прогулка и локальный туман с плавной границей",
    },
    GroundSceneCard {
        web_id: "glass-liquid",
        kind: None,
        title: "Стакан (GPU-прототип)",
        description: "Частичная жидкость, наклон и перемещение; проливание и качество ещё в работе",
    },
];

#[derive(Clone)]
struct GroundTheme {
    heading: FontFamily,
    body: FontFamily,
    background: Option<egui::TextureHandle>,
}

fn font_family(name: &'static str) -> FontFamily {
    FontFamily::Name(name.into())
}

/// Reject empty/garbage bytes before egui's TTF parse panics at pass start.
fn font_bytes_look_valid(bytes: &[u8]) -> bool {
    if bytes.len() < 16 {
        return false;
    }
    matches!(
        &bytes[..4],
        [0x00, 0x01, 0x00, 0x00] | b"OTTO" | b"true" | b"typ1" | b"ttcf"
    )
}

fn install_ground_fonts(ctx: &Context, root: Option<&Path>) {
    let mut fonts = FontDefinitions::default();
    let proportional = fonts
        .families
        .get(&FontFamily::Proportional)
        .cloned()
        .unwrap_or_default();

    let mut register = |key: &'static str, relative: &str| {
        let bytes = root
            .and_then(|root| std::fs::read(root.join(relative)).ok())
            .filter(|bytes| font_bytes_look_valid(bytes));
        if let Some(bytes) = bytes {
            fonts
                .font_data
                .insert(key.to_string(), Arc::new(FontData::from_owned(bytes)));
            let mut chain = vec![key.to_string()];
            chain.extend(proportional.iter().cloned());
            fonts.families.insert(font_family(key), chain);
        } else {
            fonts
                .families
                .insert(font_family(key), proportional.clone());
        }
    };

    register(FONT_HEADING, "assets/ui/ground/oswald.ttf");
    register(FONT_BODY, "assets/ui/ground/inter.ttf");
    ctx.set_fonts(fonts);
}

fn load_background(ctx: &Context, root: &Path) -> Option<egui::TextureHandle> {
    let path = root.join("assets/ui/ground/ground-background.jpg");
    let image = image::open(&path).ok()?;
    let rgba = image.to_rgba8();
    let size = [rgba.width() as usize, rgba.height() as usize];
    let color_image = egui::ColorImage::from_rgba_unmultiplied(size, rgba.as_raw());
    Some(ctx.load_texture(
        "ground_menu_background",
        color_image,
        TextureOptions::LINEAR,
    ))
}

fn load_ground_theme(ctx: &Context, root: Option<&Path>) -> GroundTheme {
    install_ground_fonts(ctx, root);
    GroundTheme {
        heading: font_family(FONT_HEADING),
        body: font_family(FONT_BODY),
        background: root.and_then(|root| load_background(ctx, root)),
    }
}

/// Bind ground named font families on this context before any egui pass.
/// Idempotent per [`Context`]; discovers the packaged/dev asset root.
pub fn prepare_theme(ctx: &Context) {
    let slot = theme_storage();
    if ctx.data(|d| d.get_temp::<GroundTheme>(slot)).is_some() {
        return;
    }
    let root = crate::platform::assets::discover()
        .ok()
        .map(|assets| assets.root().to_path_buf());
    prepare_theme_with_root(ctx, root.as_deref());
}

/// Same as [`prepare_theme`], with an explicit asset root (tests / missing fixtures).
pub fn prepare_theme_with_root(ctx: &Context, root: Option<&Path>) {
    let slot = theme_storage();
    if ctx.data(|d| d.get_temp::<GroundTheme>(slot)).is_some() {
        return;
    }
    let loaded = load_ground_theme(ctx, root);
    ctx.data_mut(|d| d.insert_temp(slot, loaded));
}

fn theme(ctx: &Context) -> GroundTheme {
    // Prefer the UiLayer prepass; if a test drew without prepare, still attempt once.
    // Mid-pass `set_fonts` only takes effect next pass — callers must prepare first.
    let slot = theme_storage();
    if ctx.data(|d| d.get_temp::<GroundTheme>(slot)).is_none() {
        prepare_theme(ctx);
    }
    ctx.data(|d| {
        d.get_temp::<GroundTheme>(slot)
            .expect("ground theme inserted by prepare_theme")
            .clone()
    })
}

fn heading_size(width: f32) -> f32 {
    width.mul_add(0.065, 0.0).clamp(50.0, 100.0)
}

fn card_title_size(width: f32) -> f32 {
    width.mul_add(0.018, 0.0).clamp(18.0, 26.0)
}

fn paint_backdrop(ctx: &Context, theme: &GroundTheme) {
    let screen = ctx.screen_rect();
    let painter = ctx.layer_painter(egui::LayerId::new(
        egui::Order::Background,
        egui::Id::new("ground_menu_backdrop"),
    ));
    if let Some(texture) = &theme.background {
        painter.image(
            texture.id(),
            screen,
            egui::Rect::from_min_max(Pos2::new(0.0, 0.0), Pos2::new(1.0, 1.0)),
            Color32::WHITE,
        );
    }
    // `linear-gradient(90deg, #0a0d10d9, #0a0d1050 60%, #0a0d1020)` over the photo.
    painter.rect_filled(screen, 0.0, Color32::from_rgba_unmultiplied(10, 13, 16, 32));
    let bands = [
        (0.0, 0.38, 217_u8),
        (0.38, 0.62, 80),
        (0.62, 1.0, 32),
    ];
    for (start, end, alpha) in bands {
        let min_x = screen.min.x + screen.width() * start;
        let max_x = screen.min.x + screen.width() * end;
        let band = egui::Rect::from_min_max(Pos2::new(min_x, screen.min.y), Pos2::new(max_x, screen.max.y));
        painter.rect_filled(band, 0.0, Color32::from_rgba_unmultiplied(10, 13, 16, alpha));
    }
}

fn scene_card(
    ui: &mut egui::Ui,
    theme: &GroundTheme,
    card: &GroundSceneCard,
    title_px: f32,
    actions: &mut UiActions,
) {
    let enabled = card.kind.is_some();
    let row_width = ui.available_width().min(420.0);
    let row_height = title_px.mul_add(1.25, 20.0);
    let (rect, response) = ui.allocate_exact_size(
        Vec2::new(row_width, row_height),
        if enabled {
            Sense::click()
        } else {
            Sense::hover()
        },
    );
    let hovered = enabled && response.hovered();
    let title_color = if hovered {
        GROUND_GOLD
    } else if enabled {
        GROUND_CARD
    } else {
        GROUND_DESC
    };
    if hovered {
        let line_y = rect.min.y + 13.0;
        ui.painter().hline(
            rect.min.x..=rect.min.x + 16.0,
            line_y,
            Stroke::new(1.0, title_color),
        );
    }
    // Keep one interactive widget for the entire row, including its text.
    let title_rect = ui.painter().text(
        rect.min + egui::vec2(30.0, 0.0),
        egui::Align2::LEFT_TOP,
        card.title,
        FontId::new(title_px, theme.heading.clone()),
        title_color,
    );
    ui.painter().text(
        title_rect.left_bottom() + egui::vec2(0.0, 4.0),
        egui::Align2::LEFT_TOP,
        card.description,
        FontId::new(10.0, theme.body.clone()),
        GROUND_DESC,
    );
    if enabled && response.clicked() {
        actions.pick_scene = card.kind;
    }
}

pub fn draw_scene_menu(ctx: &Context, actions: &mut UiActions, ray_ready: bool, ray_warming: bool) {
    let theme = theme(ctx);
    paint_backdrop(ctx, &theme);

    let screen = ctx.screen_rect();
    let compact = screen.width() < 640.0 || screen.height() < 650.0;
    let margin_x = screen.width() * 0.075;
    let panel_w = (620.0_f32).min(screen.width() - margin_x * 2.0);
    let heading_px = if compact { 48.0 } else { heading_size(screen.width()) };
    let card_px = if compact { 18.0 } else { card_title_size(screen.width()) };

    let body = theme.body.clone();
    let heading = theme.heading.clone();

    egui::Area::new(egui::Id::new("ground_menu_edition"))
        .anchor(egui::Align2::RIGHT_TOP, [-32.0, 28.0])
        .interactable(false)
        .show(ctx, |ui| {
            ui.label(
                RichText::new("GROUND / AIR ENGINE")
                    .font(FontId::new(10.0, body.clone()))
                    .color(GROUND_EDITION),
            );
        });

    egui::Area::new(egui::Id::new("ground_menu_tagline"))
        .anchor(egui::Align2::LEFT_BOTTOM, [margin_x, -22.0])
        .interactable(false)
        .show(ctx, |ui| {
            let text = RichText::new("Держись за поверхность.")
                .font(FontId::new(12.0, body.clone()))
                .color(GROUND_TAGLINE);
            if compact {
                egui::Frame {
                    fill: Color32::from_rgba_unmultiplied(10, 13, 16, 201),
                    inner_margin: Margin::same(5),
                    ..Default::default()
                }
                .show(ui, |ui| ui.label(text));
            } else {
                ui.label(text);
            }
        });

    let panel_top = if compact {
        50.0
    } else {
        ((screen.height() - 420.0) * 0.5).max(6.0_f32 / 100.0_f32 * screen.height())
    };
    // `styles.css` `#sceneMenu { overflow-y: auto; }` — scroll card column on short viewports.
    let bottom_reserve = if compact { 65.0 } else { 40.0 };
    let scroll_max_h = (screen.height() - panel_top - bottom_reserve).max(120.0);

    egui::Area::new(egui::Id::new("ground_menu_panel"))
        .fixed_pos(Pos2::new(margin_x, panel_top))
        .show(ctx, |ui| {
            ui.set_max_width(panel_w);
            ui.label(
                RichText::new("GROUND")
                    .font(FontId::new(heading_px, heading.clone()))
                    .color(GROUND_HEADING)
                    .strong(),
            );
            ui.add_space(if compact { 12.0 } else { 22.0 });
            ui.label(
                RichText::new("Выберите место, с которого начнётся ваша история")
                    .font(FontId::new(12.0, body.clone()))
                    .color(GROUND_SUB),
            );
            ui.add_space(if compact { 12.0 } else { 28.0 });
            let gap = if compact { 4.0 } else { 8.0 };
            egui::ScrollArea::vertical()
                .id_salt("ground_menu_cards")
                .auto_shrink([false; 2])
                .max_height(scroll_max_h)
                .show(ui, |ui| {
                    ui.spacing_mut().item_spacing.y = gap;
                    for card in GROUND_SCENE_CARDS {
                        scene_card(ui, &theme, card, card_px, actions);
                    }

                    ui.add_space(20.0);
                    let quit = RichText::new("ВЫХОД")
                        .font(FontId::new(card_px, heading.clone()))
                        .color(GROUND_CARD);
                    if ui
                        .add(egui::Label::new(quit).sense(Sense::click()))
                        .on_hover_text("Закрыть приложение (как раньше в меню)")
                        .clicked()
                    {
                        actions.quit = true;
                    }

                    if ray_ready || ray_warming {
                        ui.add_space(12.0);
                        let status = if ray_ready {
                            ("Базовый граф: готов", GROUND_GOLD)
                        } else {
                            ("Подготовка графа — смотри чеклист справа", GROUND_SUB)
                        };
                        ui.label(
                            RichText::new(status.0)
                                .font(FontId::new(10.0, body.clone()))
                                .color(status.1),
                        );
                    }
                });
        });
}

#[cfg(test)]
mod contract {
    use super::*;
    use std::path::PathBuf;

    fn source_asset_root() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..")
    }

    fn first_menu_frame(ctx: &Context) {
        let mut actions = UiActions {
            lake_weather: None,
            pick_scene: None,
            back_to_menu: false,
            quit: false,
        };
        let _ = ctx.run(
            egui::RawInput {
                screen_rect: Some(egui::Rect::from_min_size(
                    egui::Pos2::ZERO,
                    egui::vec2(1280.0, 800.0),
                )),
                ..Default::default()
            },
            |ctx| draw_scene_menu(ctx, &mut actions, false, false),
        );
    }

    #[test]
    fn clicking_earth_title_selects_the_scene() {
        let ctx = Context::default();
        prepare_theme_with_root(&ctx, Some(&source_asset_root()));
        first_menu_frame(&ctx);
        first_menu_frame(&ctx);

        let pos = egui::pos2(155.0, 401.0);
        let mut actions = UiActions {
            lake_weather: None,
            pick_scene: None,
            back_to_menu: false,
            quit: false,
        };
        for pressed in [true, false] {
            let _ = ctx.run(
                egui::RawInput {
                    screen_rect: Some(egui::Rect::from_min_size(
                        egui::Pos2::ZERO,
                        egui::vec2(1280.0, 800.0),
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
                |ctx| draw_scene_menu(ctx, &mut actions, false, false),
            );
        }
        assert_eq!(actions.pick_scene, Some(GameSceneKind::Planet));
    }

    #[test]
    fn theme_slot_is_per_egui_context() {
        let first = Context::default();
        let second = Context::default();
        let slot = super::theme_storage();
        assert!(first.data(|d| d.get_temp::<GroundTheme>(slot)).is_none());
        prepare_theme_with_root(&first, None);
        prepare_theme_with_root(&second, None);
        assert!(first.data(|d| d.get_temp::<GroundTheme>(slot)).is_some());
        assert!(second.data(|d| d.get_temp::<GroundTheme>(slot)).is_some());
    }

    #[test]
    fn first_frame_with_source_fonts_binds_named_families() {
        let root = source_asset_root();
        assert!(
            root.join("assets/ui/ground/inter.ttf").is_file(),
            "source fixture assets/ui/ground/inter.ttf missing"
        );
        assert!(
            root.join("assets/ui/ground/oswald.ttf").is_file(),
            "source fixture assets/ui/ground/oswald.ttf missing"
        );
        let ctx = Context::default();
        prepare_theme_with_root(&ctx, Some(&root));
        first_menu_frame(&ctx);
        let theme = ctx.data(|d| d.get_temp::<GroundTheme>(theme_storage()).unwrap());
        assert_eq!(theme.body, font_family(FONT_BODY));
        assert_eq!(theme.heading, font_family(FONT_HEADING));
    }

    #[test]
    fn first_frame_with_missing_fonts_falls_back_without_panic() {
        let missing = source_asset_root().join("assets/ui/ground-missing-fixture");
        assert!(!missing.exists());
        let ctx = Context::default();
        prepare_theme_with_root(&ctx, Some(&missing));
        first_menu_frame(&ctx);
        let theme = ctx.data(|d| d.get_temp::<GroundTheme>(theme_storage()).unwrap());
        assert_eq!(theme.body, font_family(FONT_BODY));
        assert!(theme.background.is_none());
    }

    #[test]
    fn first_frame_with_corrupt_fonts_falls_back_without_panic() {
        let dir = std::env::temp_dir().join(format!(
            "air-ground-corrupt-fonts-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0)
        ));
        let font_dir = dir.join("assets/ui/ground");
        std::fs::create_dir_all(&font_dir).expect("corrupt fixture dir");
        std::fs::write(font_dir.join("inter.ttf"), b"not-a-font").expect("corrupt inter");
        std::fs::write(font_dir.join("oswald.ttf"), b"also-bad").expect("corrupt oswald");
        let ctx = Context::default();
        prepare_theme_with_root(&ctx, Some(&dir));
        first_menu_frame(&ctx);
        let _ = std::fs::remove_dir_all(&dir);
        let theme = ctx.data(|d| d.get_temp::<GroundTheme>(theme_storage()).unwrap());
        assert_eq!(theme.heading, font_family(FONT_HEADING));
        assert!(theme.background.is_none());
    }

    #[test]
    fn web_inventory_matches_native_admission() {
        let playable = GROUND_SCENE_CARDS
            .iter()
            .filter_map(|card| card.kind.map(|kind| (card.web_id, kind)))
            .collect::<Vec<_>>();
        assert_eq!(playable.len(), 6);
        assert!(
            GROUND_SCENE_CARDS
                .iter()
                .any(|card| card.web_id == "glass-liquid" && card.kind.is_none())
        );
        let ids: Vec<_> = GROUND_SCENE_CARDS.iter().map(|c| c.web_id).collect();
        assert_eq!(
            ids,
            &[
                "earth",
                "rocket",
                "orbit",
                "lake",
                "lab-room",
                "forest",
                "glass-liquid"
            ]
        );
    }
}
