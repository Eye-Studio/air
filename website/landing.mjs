const STORAGE_KEY = "air-landing-lang";

const STRINGS = {
  ru: {
    skip: "Перейти к содержимому",
    navOptics: "Оптика",
    navOpen: "Открытый движок",
    navGround: "Ground",
    navDocs: "Документация",
    navBadge: "В разработке",
    langAria: "Переключить язык на English",
    menuAria: "Открыть меню",
    langLabel: "RU",
    langAlt: "EN",
    heroEyebrow: "AIR ENGINE / REALTIME 3D",
    heroLine1: "Оптика.",
    heroLine2: "В реальном",
    heroLine3: "времени.",
    heroLead1: "Первый в России реалтайм 3D-движок",
    heroLead2: "с трассировкой путей и оптической симуляцией.",
    heroSupport: "Меняйте параметры камеры. Меняйте сам кадр.",
    ctaOptics: "Исследовать оптику",
    ctaGround: "Игра Ground",
    heroCaption: "OPTICS STUDY / 001",
    brief1Title: "REALTIME",
    brief1Text: "Изменения видны сразу",
    brief2Title: "3D ENGINE",
    brief2Text: "От технологии к игровому миру",
    brief3Title: "OPEN SOON",
    brief3Text: "Готовим открытый исходный код",
    opticsKicker: "01 / ДИНАМИЧЕСКАЯ ОПТИКА",
    opticsTitle1: "Камера — часть",
    opticsTitle2: "вашего мира.",
    opticsAside1: "Настраивайте оптику в реальном времени:",
    opticsAside2: "фокусное расстояние, диафрагму, фокус",
    opticsAside3: "и выдержку. Ищите характер каждого кадра.",
    cameraLabel: "ВИЗУАЛЬНЫЙ КОНЦЕПТ / CAMERA LAB",
    cameraNote: "Параметры камеры. Один мир. Разные ощущения.",
    panelTitle: "OPTICAL CAMERA",
    focalLabel: "Фокусное расстояние",
    apertureLabel: "Диафрагма",
    focusLabel: "Дистанция фокуса",
    shutterLabel: "Выдержка",
    panelFoot: "Настройка оптики в реальном времени",
    panelDisclaimer:
      "Иллюстративный визуальный концепт на статичном фото — не живой path tracing. Полный движок доступен в Ground.",
    point1Title: "Характер кадра",
    point1Text1: "Фокусное расстояние задаёт перспективу",
    point1Text2: "и ощущение пространства.",
    point2Title: "Внимание зрителя",
    point2Text1: "Диафрагма и фокус выделяют главное",
    point2Text2: "и меняют глубину резкости.",
    point3Title: "Ощущение движения",
    point3Text1: "Выдержка помогает найти выразительность",
    point3Text2: "динамики и размытия.",
    openKicker: "02 / ОТКРЫТЫЙ ДВИЖОК",
    openTitle1: "Готовимся",
    openTitle2: "открыть код.",
    openLead1: "Air Engine готовится стать открытым движком.",
    openLead2: "Мы строим технологию, которую можно будет",
    openLead3: "изучать, развивать и использовать для своих миров.",
    open1Title: "Развиваем движок",
    open1Text: "Оптика и рендеринг в реальном времени",
    open2Title: "Создаём Ground",
    open2Text: "Первая игра на Air Engine",
    open3Title: "Готовим открытие",
    open3Text: "Исходный код — следующий этап",
    openMetaLeft: "В РАЗРАБОТКЕ",
    openMetaRight: "OPEN SOURCE / IN PREPARATION",
    groundKicker: "03 / СОЗДАНО НА AIR ENGINE",
    groundLabel: "НАША ПЕРВАЯ ИГРА",
    groundTag: "Держись за поверхность.",
    groundText1: "Космическая инди-игра о гравитации,",
    groundText2: "опасной орбите и возвращении на Землю.",
    groundCta: "Открыть Ground",
    footerTag: "3D. Оптика. Реальное время.",
    footerLeft: "Разрабатываем в России.",
    footerRight: "BUILDING IN THE OPEN",
    focalUnit: (v) => `${v} мм`,
    apertureUnit: (v) => `f / ${(v / 10).toFixed(1)}`,
    focusUnit: (v) => `${(v / 10).toFixed(1)} м`,
    shutterUnit: (v) => `1 / ${v} с`,
  },
  en: {
    navDocs: "Documentation",
    skip: "Skip to content",
    navOptics: "Optics",
    navOpen: "Open engine",
    navGround: "Ground",
    navBadge: "In development",
    langAria: "Switch language to Russian",
    menuAria: "Open menu",
    langLabel: "EN",
    langAlt: "RU",
    heroEyebrow: "AIR ENGINE / REALTIME 3D",
    heroLine1: "Optics.",
    heroLine2: "In real",
    heroLine3: "time.",
    heroLead1: "Russia’s first realtime 3D engine",
    heroLead2: "with path tracing and optical simulation.",
    heroSupport: "Change the camera parameters. Change the frame itself.",
    ctaOptics: "Explore optics",
    ctaGround: "Play Ground",
    heroCaption: "OPTICS STUDY / 001",
    brief1Title: "REALTIME",
    brief1Text: "Changes are visible immediately",
    brief2Title: "3D ENGINE",
    brief2Text: "From technology to a playable world",
    brief3Title: "OPEN SOON",
    brief3Text: "Preparing the open-source release",
    opticsKicker: "01 / DYNAMIC OPTICS",
    opticsTitle1: "The camera is part",
    opticsTitle2: "of your world.",
    opticsAside1: "Tune optics in realtime:",
    opticsAside2: "focal length, aperture, focus",
    opticsAside3: "and shutter. Find the character of every frame.",
    cameraLabel: "VISUAL CONCEPT / CAMERA LAB",
    cameraNote: "Camera parameters. One world. Different feels.",
    panelTitle: "OPTICAL CAMERA",
    focalLabel: "Focal length",
    apertureLabel: "Aperture",
    focusLabel: "Focus distance",
    shutterLabel: "Shutter speed",
    panelFoot: "Realtime optics controls",
    panelDisclaimer:
      "Illustrative visual concept on a still photo — not live path tracing. The full engine is available in Ground.",
    point1Title: "Frame character",
    point1Text1: "Focal length sets perspective",
    point1Text2: "and the feel of space.",
    point2Title: "Viewer attention",
    point2Text1: "Aperture and focus isolate the subject",
    point2Text2: "and reshape depth of field.",
    point3Title: "Sense of motion",
    point3Text1: "Shutter helps find expressive",
    point3Text2: "motion and blur.",
    openKicker: "02 / OPEN ENGINE",
    openTitle1: "Preparing",
    openTitle2: "to open the code.",
    openLead1: "Air Engine is preparing to become an open engine.",
    openLead2: "We are building technology you will be able",
    openLead3: "to study, extend, and use for your own worlds.",
    open1Title: "Building the engine",
    open1Text: "Optics and rendering in realtime",
    open2Title: "Making Ground",
    open2Text: "The first game on Air Engine",
    open3Title: "Preparing the release",
    open3Text: "Source code is the next stage",
    openMetaLeft: "IN DEVELOPMENT",
    openMetaRight: "OPEN SOURCE / IN PREPARATION",
    groundKicker: "03 / BUILT ON AIR ENGINE",
    groundLabel: "OUR FIRST GAME",
    groundTag: "Hold on to the surface.",
    groundText1: "A space indie game about gravity,",
    groundText2: "a dangerous orbit, and returning to Earth.",
    groundCta: "Open Ground",
    footerTag: "3D. Optics. Realtime.",
    footerLeft: "Built in Russia.",
    footerRight: "BUILDING IN THE OPEN",
    focalUnit: (v) => `${v} mm`,
    apertureUnit: (v) => `f / ${(v / 10).toFixed(1)}`,
    focusUnit: (v) => `${(v / 10).toFixed(1)} m`,
    shutterUnit: (v) => `1 / ${v} s`,
  },
};

function readStoredLang() {
  try {
    const value = localStorage.getItem(STORAGE_KEY);
    if (value === "en" || value === "ru") return value;
  } catch {
    /* ignore */
  }
  return "ru";
}

function storeLang(lang) {
  try {
    localStorage.setItem(STORAGE_KEY, lang);
  } catch {
    /* ignore */
  }
}

function applyLanguage(lang) {
  const pack = STRINGS[lang] || STRINGS.ru;
  document.documentElement.lang = lang;

  document.querySelectorAll("[data-i18n]").forEach((node) => {
    const key = node.getAttribute("data-i18n");
    const value = pack[key];
    if (typeof value === "string") node.textContent = value;
  });

  document.querySelectorAll("[data-i18n-aria]").forEach((node) => {
    const key = node.getAttribute("data-i18n-aria");
    const value = pack[key];
    if (typeof value === "string") node.setAttribute("aria-label", value);
  });

  const toggle = document.getElementById("lang-toggle");
  if (toggle) {
    toggle.setAttribute("aria-pressed", lang === "en" ? "true" : "false");
    const label = toggle.querySelector("[data-lang-label]");
    const alt = toggle.querySelector("[data-lang-alt]");
    if (label) label.textContent = pack.langLabel;
    if (alt) alt.textContent = pack.langAlt;
  }

  document.querySelectorAll("#camera-panel input[type='range']").forEach((input) => {
    updateControl(input, pack);
  });

  storeLang(lang);
}

function updateControl(input, pack = STRINGS[document.documentElement.lang] || STRINGS.ru) {
  const value = Number(input.value);
  const unit = input.dataset.unit;
  let text = String(value);
  if (unit === "mm") text = pack.focalUnit(value);
  if (unit === "f") text = pack.apertureUnit(value);
  if (unit === "m") text = pack.focusUnit(value);
  if (unit === "shutter") text = pack.shutterUnit(value);

  const output = document.getElementById(`${input.id}-out`);
  if (output) output.textContent = text;

  const root = document.documentElement;
  const focal = Number(document.getElementById("focal")?.value || 35);
  const aperture = Number(document.getElementById("aperture")?.value || 18);
  const focus = Number(document.getElementById("focus")?.value || 24);
  const shutter = Number(document.getElementById("shutter")?.value || 120);

  // Illustrative CSS-only response on a still photo — not a renderer.
  const blur = Math.max(0, (22 - aperture) * 0.08 + Math.abs(focus - 24) * 0.015);
  const scale = 1 + (focal - 35) * 0.0025;
  const shift = (35 - focal) * 0.08;
  const bright = 0.86 + Math.min(0.28, 90 / shutter);
  const contrast = 0.92 + (aperture / 160) * 0.2;
  const saturate = 0.9 + (1 - Math.min(1, blur / 2.2)) * 0.2;

  root.style.setProperty("--camera-blur", `${blur.toFixed(3)}px`);
  root.style.setProperty("--camera-scale", scale.toFixed(4));
  root.style.setProperty("--camera-shift", `${shift.toFixed(2)}%`);
  root.style.setProperty("--camera-bright", bright.toFixed(3));
  root.style.setProperty("--camera-contrast", contrast.toFixed(3));
  root.style.setProperty("--camera-saturate", saturate.toFixed(3));
}

function bindCameraDemo() {
  const panel = document.getElementById("camera-panel");
  if (!panel) return;
  panel.addEventListener("input", (event) => {
    const target = event.target;
    if (!(target instanceof HTMLInputElement) || target.type !== "range") return;
    updateControl(target);
  });
  panel.querySelectorAll("input[type='range']").forEach((input) => updateControl(input));
}

function bindLanguageToggle() {
  const toggle = document.getElementById("lang-toggle");
  if (!toggle) return;
  toggle.addEventListener("click", () => {
    const next = document.documentElement.lang === "en" ? "ru" : "en";
    applyLanguage(next);
  });
}

function bindMobileNav() {
  const button = document.getElementById("nav-menu");
  const panel = document.getElementById("nav-panel");
  if (!button || !panel) return;

  const close = () => {
    panel.hidden = true;
    button.setAttribute("aria-expanded", "false");
  };

  button.addEventListener("click", () => {
    const open = panel.hidden;
    panel.hidden = !open;
    button.setAttribute("aria-expanded", open ? "true" : "false");
  });

  panel.querySelectorAll("a").forEach((link) => {
    link.addEventListener("click", close);
  });
}

const initial = readStoredLang();
applyLanguage(initial);
bindLanguageToggle();
bindCameraDemo();
bindMobileNav();
