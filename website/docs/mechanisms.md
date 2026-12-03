# Air Engine: устройство и настройки

<!-- Native Windows demo packaging only; not a browser setting or web runtime asset. -->
Обычная упаковка Windows-демо по умолчанию копирует проверенные lossless PNG и урезанный `manifest.json` (`png-only`) из нативного pinned-каталога `native/release-assets/orbit-world-texture-derivatives/` в пакетный подкаталог `assets/orbit-world-texture-derivatives/`. Этот pinned-каталог не входит в web runtime. Флаг `--orbit-jpeg-only` оставляет только авторские JPEG; `--orbit-derivatives-dir` по-прежнему подставляет проверенный абсолютный QA-export. При отсутствии или ошибке PNG нативный runtime откатывается к JPEG. Браузер и обычные игровые настройки не меняются. Внутренний отчёт: [orbit Windows demo PNG package](docs/orbit-windows-demo-png-package-2026-11-29.md).

Публичное описание механизмов Air Engine. Контролы сверены с [index.html](index.html), [реестром настроек](engine/settings-registry.js) и [браузерным хостом](env/browser/app.js). Значения в HTML — начальное состояние интерфейса: сохранённые предпочтения и допуск текущей сцены могут его изменить. Наличие реализации не означает завершённую проверку качества и скорости на всех устройствах.

## Архитектура {#architecture}

Назначение: один кадр Pro Render в браузере через WebGPU RHI; сцена и настройки собираются на CPU, GPU выполняет compute/фрагментные проходы.

- Меню сцен: `#sceneMenu`, карточки `data-scene-id` (`earth`, `rocket`, `orbit`, `lake`, `lab-room`, `forest`, `glass-liquid`).
- Панель `#controls` / `#settingsBtn`; вкладки `data-settings-tab`.
- Реестр привязок: [`engine/settings-registry.js`](engine/settings-registry.js); хост кадра: [`env/browser/app.js`](env/browser/app.js), презентер [`env/browser/presenter.js`](env/browser/presenter.js).
- Порядок Pro Render (манифест): `trace → direct → glass → specular → glossy → indirect → atmosphere → output` в [`shaders/webgpu/ray-pass-manifest.js`](shaders/webgpu/ray-pass-manifest.js); диспетчер [`rhi/webgpu.js`](rhi/webgpu.js).

Зависимости: WebGPU в браузере (WebGL fallback в репозитории не заявлен). Нативный wgpu-фронтенд существует отдельно; паритет функций с браузером здесь не утверждается. Стоимость: многопроходная компиляция и dispatch; отражения могут дособираться в фоне.

Слои разделяют данные игры, физический мир, платформенный хост и графический RHI. Графический проход получает геометрию, материалы, свет и камеры, но не должен самостоятельно решать игровые правила. Промежуточный G-buffer хранит результат первичного пересечения; следующие проходы читают его вместо повторной трассировки первичного луча. Не все проходы выполняются для каждого кадра: важны активная сцена, доступность ресурсов и запрос функции. Манифест описывает зависимости, а не обещает одинаковую стоимость всех сцен.

## Режимы рендера и path tracing {#render-modes}

Назначение: выбрать прямой ray-solver или прогрессивный path tracing и опциональную косвенную схему.

- `#renderSolver`: `ray` | `path`.
- Spatial GI (`indirectTechnique`, `reconstructed`) — отдельный исследовательский вариант, не настройка текущей публичной сборки. Его интерфейс нельзя искать в опубликованном меню.

Поток: solver пишется в пакет кадра из app.js → RHI выбирает проходы. Исследовательская реконструкция косвенного света не является общим GI для всех сцен. Compare: `#compareLeftSolver` / `#compareRightSolver` (`inherit` | `ray` | `path`).

Лимиты: path tracing не означает завершённый color bleeding; spatial GI не универсален. Аппаратное ускорение RT / DXR здесь не документируется.

Ray-режим рассчитывает предусмотренные графом прямые и вторичные пути. Path-режим добавляет стохастическую оценку косвенного переноса и использует накопление выборок во времени. Поэтому шум при малом числе выборок ожидаем, но чёрная поверхность или пропавший свет не должны автоматически считаться «обычным шумом». Движение камеры и изменение освещения ограничивают пригодность старой истории; сглаживание не заменяет правильный перенос света.

## Прямой свет и тени {#direct-light-shadows}

Назначение: направленное Солнце, локальный свет, ambient и тени (в т.ч. персонаж).

- Солнце: `#enableSun`, `#sunElevation`, `#sunAzimuth`, `#sunIntensity`.
- Локальный свет: `#lightIntensity`, `#lightR`/`#lightG`/`#lightB`.
- Ambient: `#ambientMethod` — `off` | `flat` | `hemi`.
- Тени: `#enableShadows`; `#shadowMethod` — `hard` | `poisson` | `analytic`.
- Персонаж: `#characterShadowBackend` — `cpu` | `gpu` (experimental); применение на следующем входе в сцену; `#characterShadowBackendStatus`.

Алгоритм: направленные/локальные выборки в шейдерах теней ([`shaders/webgpu/ray-shadow-directional.js`](shaders/webgpu/ray-shadow-directional.js), [`ray-shadow-local.js`](shaders/webgpu/ray-shadow-local.js)); analytic — выбранный UI-метод, не заявка на «идеальную» видимость. Compare: `#compareLeftShadow` / `#compareRightShadow`.

Стоимость растёт с методом и обновлением силуэта персонажа. GPU-бэкенд теней персонажа — experimental.

Hard проверяет видимость выбранного направления на источник. Multipoint объединяет несколько выборок протяжённого источника; шум и число запросов зависят от схемы выборок. Analytic использует предусмотренные реализацией геометрические оценки частичной видимости. Это не один универсальный алгоритм для любого меша и любой лампы. Тень персонажа должна опираться на анимированный меш, а переключатель CPU/GPU относится к обновлению его представления, не к замене человека капсулой. Атмосферное ослабление и рассеянное освещение — отдельные составляющие, их нельзя подменять постоянной яркостью материала.

Когда данных треугольников и капсул персонажа нет, [`rhi/webgpu-scene-buffers.js`](rhi/webgpu-scene-buffers.js) не заполняет и не загружает уже пустой блок повторно. Начальное нулевое состояние обеспечивает WebGPU; после удаления персонажа блок очищается один раз. Активные данные и отдельные диапазоны CPU BVH / GPU-refit обновляются как прежде. Это сокращает загрузки данных, но само по себе не доказывает прирост FPS.

## Отражения и стекло {#reflections-glass}

Назначение: зеркальные/glossy отражения и стеклянный transport в цепочке Pro Render.

- `#enableReflections`, `#enableSmartReflections`.
- `#reflectionBlurMethod`: `off` | `noise` | `poisson`.
- `#enableReflectionShadows`, `#reflectionMaxDist`.

Поток: после direct идут glass/specular/glossy ([`ray-pass-manifest.js`](shaders/webgpu/ray-pass-manifest.js)); reflection-проходы могут компилироваться асинхронно (`rhi/webgpu.js`). Сцены с кольцом/водой включают primary transmission в политике кадра app.js. Compare: `#compareLeftReflections` / `#compareRightReflections`.

Лимиты: «умные» отражения — эвристика качества/стоимости, не полный спектральный BRDF. Сцена `glass-liquid` и жидкость в сосудах — отдельные шейдеры ([`shaders/webgpu/ray-liquid.js`](shaders/webgpu/ray-liquid.js)); не смешивать с полным паритетом lake optics.

Для отражения меняется направление вторичного луча относительно нормали; для преломления учитывается переход между средами. Вклад отражения у диэлектрика зависит от угла, а не просто от постоянной прозрачности. Протяжённый путь внутри поглощающей среды ослабляет свет. Цена растёт из-за дополнительных пересечений, теневых запросов и ветвления путей. Ограничение дистанции отражений — реальный компромисс полноты сцены, а размытие отражений не исправляет отсутствующую геометрию.

## Камера и глубина резкости {#camera-dof}

Назначение: оптика вида и боке вне плоскости фокуса.

- HUD: `#fovMinusBtn`, `#fovPlusBtn`, `#cameraModeToggle` (свободная / привязанная).
- `#fov`, `#aperture`, `#manualFocusDist`, `#autoFocus`, `#thirdPerson`, `#handheldCam`.
- DOF: `#dofMode` — `off` | `multiply` | `noise` | `smoothGpu`; `#dofNoiseResample`.
- `#autoISO`, `#crosshair`; превью анимации: `#characterAnimSelect`.

Поток: параметры камеры → пакет → lens/motion/output DOF в RHI; demand на DOF-пайплайны откладывается до запроса. Compare: `#compareLeftDof` / `#compareRightDof`.

Лимиты: режимы DOF — разные аппроксимации; отсутствие артефактов и «кинокачества» не заявлено. Часть исследовательских DOF-кандидатов в skills остаётся OFF и сюда не переносится как shipped.

Глубина резкости использует расстояние до поверхности и параметры объектива для оценки круга нерезкости. Плоскость фокуса должна оставаться резкой, а передний и задний планы требуют разного обращения с перекрытиями. Большая апертура увеличивает потенциальный диаметр размытия и стоимость выборок. Auto ISO управляет экспозицией; оно не добавляет свет в сцену и не должно использоваться для маскировки ошибок освещения. При сравнении алгоритмов фиксируйте фокус, апертуру и экспозицию.

## Temporal AA, апскейл и motion blur {#temporal-upscale-motion}

Назначение: снизить внутреннее разрешение, сгладить историю и размыть движение.

- `#pixelScale` (1–4), `#proceduralMipFiltering`.
- `#webgpuUpscaler` — кубическое восстановление кадра без temporal accumulation (текст UI).
- `#webgpuFrameGen`, `#webgpuFrameGenMode` (`hold` | `reproject`), `#webgpuRenderFps`.
- `#temporalBlend`, `#motionBlur`, `#glowStrength`, `#lensGhosts`, `#lensStreak`, `#enableAA`.
- Post: `#computePost` (`off` | `sharpen`), `#computeSharpness`.

Поток: полный ray-pass с частотой Render FPS; между кадрами — FG Lite (reproject по screen-space estimate). Frame gen отключается при stereo/compare/path tracing в app.js. MetalFX в native не реализован (базовый гид репозитория).

Лимиты: upscaler не равен DLSS/FSR; FG — не полный per-pixel motion vector pass. Числовые FPS-гейты здесь не публикуются.

`pixelScale=2` уменьшает ширину и высоту внутреннего кадра вдвое — первичных пикселей становится примерно в четыре раза меньше. Апскейлер увеличивает этот кадр, но не восстанавливает автоматически все потерянные детали. Post AA обрабатывает контрастные края; фильтрация мелких текстур и процедурных узоров решает другую задачу. Motion blur должен зависеть от экранного перемещения за выдержку, а не от одной мировой скорости. Различайте частоту настоящих отрисованных кадров и частоту показа с FG: высокая вторая не доказывает дешёвый рендер или низкую задержку.

## Атмосфера и туман {#atmosphere-fog}

Назначение: рассеяние неба/воздуха, облачный слой и локальный туман леса.

- `#enableAtmosphere`, `#adaptiveAtmosphere` (+ `#adaptiveAtmosphereStatus`).
- `#atmosphereDensity`, `#atmosphereThickness`, `#atmosphereR`/`G`/`B`.
- Облака: `#enableCloudLayer`, `#cloudLayerBottom`/`Top`/`Density`, `#cloudTransportStatus`.
- Лесная трава (смежный env-контрол): `#forestGrass`.
- Отдельного checkbox «fog» в UI нет: локальный fog идёт из спецификации forest при `#enableAtmosphere` (пакет `render.localFog` в app.js) и прохода [`rhi/webgpu.js`](rhi/webgpu.js) / compose [`shaders/webgpu/local-fog-compose.mjs`](shaders/webgpu/local-fog-compose.mjs).

Поток: atmosphere-проход Pro Render; adaptive готовит reuse только для подходящих clear ground видов (текст UI). Compare: `#compareLeftAtmosphere` / `#compareRightAtmosphere`.

Метод: вдоль луча оцениваются плотность среды, поглощение/рассеяние и свет, дошедший от источника до точки выборки. Пропускание имеет вид `T = exp(-opticalDepth)`; итог объединяет ослабленный фон и добавленное рассеянное излучение. Туман — локальная среда с пространственной плотностью, поэтому влияет и на объекты, и на фон за ними. На длинных касательных путях у горизонта запросы видимости Солнца и рельефа могут стать особенно дорогими. См. [RGB-перенос](shaders/webgpu/ray-atmosphere-transport.js).

Опубликованный адаптивный путь атмосферы допускается только для подходящих видов Earth: clear/dry, внутри оболочки, с достаточной оценкой покрытия планетой. Его нельзя считать общим ускорением любой сцены. Код: [поле переноса](shaders/webgpu/ray-aerial-field.js), [владелец GPU-ресурса](rhi/webgpu-aerial-field.js). Новые варианты RGB-упаковки, порога покрытия и поддержки касательной плоскости проверяются отдельно и не включены этой документацией в релиз. Согласие глубины и нормалей само по себе не доказывает одинаковую видимость Солнца.

### Не в поставке — orbital cloud radial footprint filter (черновик, 2026-12-02)

**Не релиз:** кандидат в отдельной ветке разработки; в текущей публичной сборке и меню настроек отсутствует. Не путать с штатным `#enableCloudLayer` и `cloudTransport`.

Назначение (проект): на орбитальных высотах, когда угловой след пикселя на оболочке облаков сопоставим с толщиной слоя (лимб и широкий FOV), уменьшить стоимость cloud transport, оставив один представительный проход по слою и масштабируя вклад по **радиальному покрытию пикселя** (`pixelCoverage`), вместо полного набора выборок на каждый луч. Пороги сравнивают метровый след (`footprintM = cloudMidDist × angularSpread`) с толщиной слоя; внутренний надир с малым следом остаётся с полным покрытием. Для смещения представительного луча `cloudPrimaryStratifyUvFromRay` использует **симметричный моноскопический след** (`tan(fov/2)` по осям камеры) и общий `rayPrimaryAngularSpread`; пер-глазные касательные проекции XR (`uEyeProjectionTangents`) в этом порте не требуются и не подключаются. Кооперативная квадратура **чистого воздуха** (cooperative clear-air) по отчёту кандидата не меняется.

Связка с Pro Render: в [`ray-pass-manifest.js`](shaders/webgpu/ray-pass-manifest.js) флаг `primarySkyFootprint` включается только на проходе `direct` и только пока `cloudTransport !== false`. При явном `cloudTransport=false` (clear bank) `direct-prepare.wgsl` сохраняет прежние нулевые cloud-заглушки без `integratePrimarySkyClouds` и без footprint-UV; при включённом transport фильтрация и моно-FOV stratify остаются на Direct. Контракт: `tests/ray-clouds.test.mjs` (SHA `81ab346be1a2…` для QA-профиля `maxSpheres=32`, dry relief).

Источники кандидата (не в main): генератор [`ray-clouds.js`](shaders/webgpu/ray-clouds.js), след пикселя [`ray-footprint.js`](shaders/webgpu/ray-footprint.js), контрактные тесты [`tests/ray-clouds.test.mjs`](tests/ray-clouds.test.mjs). Сборка: полная сборка шейдеров; 11 узловых тестов пройдено, 1 пропущен; нативный Naga на Windows release без ошибок.

Зафиксированный нативный A/B (диагностика, не заявление о качестве кадра): RTX 3060 Ti, ~800 km, фиксированный момент simulated time `uTime=9`, внутреннее 640×400, сравнение четырёх max HDR неба на том же backend — Vulkan maxima 0.9092/0.6985/1.3864/1.5340 → 0.4724/0.4345/0.6572/0.6756; DX12 0.7112/0.5633/1.4922/1.7189 → 0.4364/0.3853/0.6719/0.7358. Времена компиляции `directPrepare` в одном прогоне: ~8.4 s (Vulkan) и ~5.3 s (DX12); холодный baseline и FPS не контролировались.

Ограничения: нет приёмки по изображению, нет проверки браузерного WebGPU, Metal и сцен вне орбитального лимба; maxima HDR — грубый числовой свидетель, не замена визуального QA.

## Рельеф и снимки местности {#terrain-imagery}

Назначение: планетарный рельеф Earth и опциональный диагностический tile-слой.

- Повтор загрузки: `#terrainRetryBtn`; HUD `#terrainDebugHud`.
- Провайдер тайлов (не глобальный LOD-рельеф сцены): `#enableGoogleTerrainProvider`, `#googleMapsApiKey` (disabled placeholder), `#googleMapZoom`, `#terrainProviderStatus`, `#terrainProviderPreview`.

Поток: DEM/overview грузится отдельно от toggle провайдера; [планетарный поток рельефа](engine/terrain/planet-relief-stream.mjs) и [браузерный владелец](env/browser/terrain-stream.js) управляют готовностью данных. Диагностический провайдер normal/terrarium не равен основному покрытию поверхности и не превращает его в Google Maps.

Рельеф задаёт высоты, а снимки — цвет поверхности: это разные наборы данных и разные уровни детализации. В локальных областях используются более подробные данные; вне их нужна родительская планетарная поверхность, а не висящая плоскость. Большие мировые координаты не следует бездумно передавать в float32: физика и рендер используют локальные представления и привязки. Детализация должна зависеть от видимой ошибки и доступного бюджета, но наличие стриминга не означает завершённую оптимизацию каждого масштаба.

Лимиты: filehost/ETOPO fallback и тонкий streaming — отдельные runtime gates; полный глобальный LOD/imagery parity не утверждается. Не публиковать адреса LAN/учётки ключей.

## Вода {#water}

Назначение: поверхность озера и погода волн; диэлектрик water/glass в трассировке.

- Контейнер `#waterWeatherControls`; динамические id из [`engine/water/weather-controls.js`](engine/water/weather-controls.js): `#waterStorm`, `#waterWindSpeed`, `#waterWindAzimuth`.
- UI явно: experimental linear waves; breaking crests, foam и spray ещё не реализованы.

Поток: weather → `applyToBody` для `surface-waves` → GPU packet ([`engine/water/gpu-packet.js`](engine/water/gpu-packet.js)) → пересечения/transport [`shaders/webgpu/ray-water.js`](shaders/webgpu/ray-water.js). Сцена Lake; native lake/optics/FPS gates по skills остаются открытыми — не заявлять паритет.

Лимиты: незавершённая вода (берег, каустика, штормовая пена, полный underwater look). Сцена `glass-liquid` — сосуды, не замена Lake.

Когда сборка включает хост `glass-liquid` с fatal-RAF gate: при фатальной ошибке симуляции, отрисовки или устройства браузерный хост перестаёт планировать следующие кадры (`requestAnimationFrame`) и один раз публикует сообщение в статус ([`env/browser/glass-liquid.mjs`](env/browser/glass-liquid.mjs), [`env/browser/glass-liquid-lifetime.mjs`](env/browser/glass-liquid-lifetime.mjs)). Это политика расписания по наличию возможности в сборке; не утверждение о публичном деплое. Нет заявления, что последний отрисованный кадр, canvas/пиксели или состояние пролива переживают реальную потерю GPU-устройства. Самовосстановления нет — дальше только `R` (перезагрузка страницы) или выход в меню / уход со страницы, где lifetime один раз дожидает незавершённые задачи и снимает владельцев. Солвер, пролив и оптика не менялись; FPS не заявляется. Node CPU harness: `tests/glass-host-startup.test.mjs`. GPU / deploy gates открыты, пока нет успешного web release build с admitted release inputs.

Водоём и стакан — разные задачи. Для водоёма достаточно моделировать свободную поверхность и производные её высоты для нормалей; симуляция всей толщи частицами была бы слишком дорогой. Для малого сосуда нужны частицы/связность жидкости, контакты со стенками, шаг времени и отображение поверхности. Jolt отвечает за твёрдые тела и контакты, а не автоматически за GPU-гидродинамику. Окраска воды должна зависеть от оптической длины пути, прозрачность — учитывать преломлённый вид дна и мира, а не только alpha смешивание. Эти требования не являются заявлением, что все они уже качественно реализованы.

## Физика и управление {#physics-control}

Назначение: шаг солвера, отскоки и управление игроком/камерой.

- `#physicsBackend`: `jolt` | `wasm` | `js`; статус `#physicsBackendStatus`. Hint: fallback Jolt → WASM → JS; мир в double, WASM — surface-relative local step.
- `#gravity`, `#floorBounce`, `#objBounce`.
- Режим камеры `#cameraModeToggle`; `#thirdPerson`; свободное движение обрабатывается в app.js (клавиши вида `KeyW` и др.).

Поток: [`engine/physics/engine.js`](engine/physics/engine.js), Jolt-обёртки; rebasing больших координат — зона physics skill, не «бесконечный мир без ограничений».

Лимиты: выбор backend не доказывает паритет контактов browser/native. Лесной ground/contacts — отдельные квалификации, не общий FPS.

В нативном меню «Лес с туманом» открывает сцену с космонавтом; `C` переключает камеру. [Jolt](native/src/physics/jolt.rs) резервирует 3 275 тел для 3 264 коллайдеров стволов, персонажа, грунта и запаса. Графика рисует стволы как статическую геометрию, не добавляя их в набор боксов трассировки. Если атмосфера включена, [общий шейдер локального тумана](shaders/webgpu/local-fog-compose.mjs) получает плотность из описания сцены через [нативный проход](native/src/gfx/local_fog.rs). Браузерный многоуровневый LOD в этот нативный маршрут не входит.

Физический шаг и частота показа кадров различаются. Коллизия опирается на форму контакта, графика — на визуальное представление; расхождение этих размеров нельзя исправлять лишь перемещением камеры. Большой мир требует согласованного переноса локальной системы координат: вместе с объектом должны перемещаться физические и графические данные, а не только его картинка.

## Платформы и VR {#platforms-vr}

Назначение: текущий браузерный хост и заготовки стерео; VR не завершён.

- Браузер: WebGPU, canvas `#glcanvas`, boot `#bootLoader*`. История `#bootLoaderHistory` пишется только при старте/завершении фазы репортера; текущая строка `#bootLoaderProcess` показывает live elapsed. После успешного `Boot · ready` хост один раз выставляет `100%` (`publishSuccess`) перед скрытием лоадера, если сцена не закрыта; план 24 — верхняя граница опциональных RHI-фаз, а не обязательное число шагов lab. Post-boot shader checklist (progressive core / relief preparation) — отдельная HUD-диагностика после create RHI; см. [boot progress](docs/boot-task-yield.md).
- Нативный desktop CLI (не browser/Android и не env): `gl-native --scene orbit` сразу вызывает тот же вход загрузки сцены, что и кнопка меню. Допустимые стабильные id: `earth`, `lab-room`, `orbit`, `lake`, `rocket`, `forest` ([`native/src/cli.rs`](native/src/cli.rs), [`native/src/scene/mod.rs`](native/src/scene/mod.rs)). Без флага остаётся обычное меню. Browser-only `glass-liquid` и скрытые переменные окружения не поддерживаются.
- Стерео UI: `#stereo3d`, `#stereoSep` — side-by-side / immersive flag в пакете кадра, не SteamVR/WebXR-сессия.
- RHI status: `#rhiBackendStatus` (метка WebGPU в HTML).
- Нативное меню сцен (ревизия `a465f4e25`): [`ground_scene_menu.rs`](native/src/ui/ground_scene_menu.rs) повторяет порядок и тексты карточек веб-`#sceneMenu` (`earth`, `rocket`, `orbit`, `lake`, `lab-room`, `forest`; `glass-liquid` в списке, но не запускается). Тема GROUND (шрифты Oswald/Inter и фон) читается из выбранного корня ресурсов через [`platform/assets`](native/src/platform/assets.rs): явный `AIR_RESOURCE_ROOT` с каталогом `assets/`, иначе `assets/` рядом с исполняемым файлом; отладка может падать на дерево исходников, релиз — нет. Перед первым egui-проходом `UiLayer` вызывает `prepare_theme` (конструктор и prepass): egui применяет `set_fonts` только со следующего прохода, поэтому отложенная установка внутри отрисовки ломала первый кадр. Прокрутка карточек — вертикальный `ScrollArea`, как `#sceneMenu { overflow-y: auto }`. Локальная проверка: 18 Node зелёных, успешная release-сборка `native-jolt`, Windows Vulkan (RTX 3060 Ti) — первый кадр с веб-фоном/шрифтами, прокрутка, вход в Orbit и возврат в меню по `M`. Это не публикация веба и не приёмка установленного пакета; нативный Glass Liquid, полный паритет настроек и «холодный» старт не заявлены.

Лимиты: цель platform parity перечисляет независимые VR-маршруты (SteamVR, standalone headset, streaming); успешный SBS, Naga или наличие SDK не делают VR ready. Mobile/store acceptance не закрыты. Не утверждать feature parity native ↔ browser.

WebGPU — браузерный интерфейс GPU; native использует wgpu поверх доступного бэкенда. Общее описание сцены и шейдерные контракты уменьшают дублирование, но хост всё равно отвечает за окно, поверхность, ввод, жизненный цикл и особенности устройства. Код native: [renderer](native/src/gfx/renderer.rs). В полноценном XR нужны позы и проекции глаз от runtime, корректная подача кадров и контроллеры; простое деление экрана на два изображения этого не обеспечивает.

## Производительность и диагностика {#performance-diagnostics}

Подготовка отдельных шейдеров рельефа показывает состояния `queued`, `preparing`, `ready`, `error`, `cancelled` и сохраняет время очереди и подготовки. Это время включает работу хоста и создание pipeline, а не GPU-время кадра. Компактная метка продолжает показывать текущий этап после готовности ядра и отличает подготовленный банк от активного. Под той же строкой (свернуто по умолчанию) можно раскрыть список неизменяемых записей: сначала `preparation[]` целевого relief-банка (`getReliefSourceStatus`), плюс leaf-строки активного банка из `getActivePipelinePreparationStatus()` — во время компиляции canonical core или optional reflection (`compiling`/`error` по `base`/`glossy`/`indirect`) и terminal-строки с сохранёнными ms, пока RHI держит их в `activeBank.preparationSnapshot` (пустой или новый снимок сразу убирает pipeline-строки из HUD, без локального кэша). Без синтетических этапов вне этих снимков. Кнопка на панели, Enter/Space, прокрутка до 160px. Статус опрашивается не чаще одного раза в 200 мс. Раскрываемый checklist на обычных сценах без progressive core включается, если RHI экспортирует эти telemetry-методы (`shaderChecklistOnly`: только рельеф/отражение и список, без preview/canonical-core строк); пустая панель не показывается. Без обоих hooks хост выставляет seam `ordinary-rhi:shader-checklist-telemetry-unavailable`. Реализация: `rhi/webgpu-pro-pipelines.js`, `env/browser/progressive-core-status.mjs`, `env/browser/app.js`. Это диагностика, не ускорение FPS.

Назначение: ограничить частоту симуляции/кадра и снять локальный CPU-снимок настроек.

- `#targetFps` (`0` Unlimited, 30…144).
- HUD: `#fpsHud`, `#cameraHud`, `#clockHud`.
- Диагностика: `#downloadSceneDiagnostics`, `#sceneDiagnosticsStatus`, `#sceneDiagnosticsPrivacy` — локальный JSON по клику, без URL/query; CPU staging, не GPU readback ([`env/browser/scene-diagnostics.js`](env/browser/scene-diagnostics.js)). Поле `activePipelinePreparation` — одноразовый снимок подготовки leaf pipeline активного банка (`queued`/`preparing`/terminal, owner, elapsed по `performance.now`); отдельно от `getReliefSourceStatus().preparation` целевого рельефного банка. При общем pipeline cache стадии shader/pipeline не разделяются (`combined-cache`); без RHI значение явно `null`. Без URL, WGSL и сырых логов; не меняет расписание компиляции и не читает GPU ([`rhi/webgpu-pro-pipelines.js`](rhi/webgpu-pro-pipelines.js)).
- Compare split: `#compareMode` и left/right overrides; полнокадровый post остаётся глобальным.
- Opt-in GPU pass timing в RHI через query `gpuPassPerf` (код [`rhi/webgpu.js`](rhi/webgpu.js)) — инструмент разработки, не публичный бенчмарк сайта.

Лимиты: HUD FPS и download diagnostics не заменяют принятые runtime/image gates. Не копировать сырые логи, профили устройств или переписку в публичные статьи. Изолированные aerial/cost прогоны — evidence в internal docs, не «принятая производительность релиза».
