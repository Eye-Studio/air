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

**Диагностика geographic-camera QA (только loopback, не обычная игра):** модуль [`env/browser/geographic-camera-qa.mjs`](env/browser/geographic-camera-qa.mjs) монтирует панель кликовых waypoint'ов камеры без параметра `qa` и без скрытого apply при загрузке. Earth-когорта: `scene=earth&reliefSourceCohorts=1&cohortCameraQA=1` плюс обязательные конечные `geoLat`/`geoHeight` (и опционально `geoLon`); кнопки `.075` восток и `.05` actor. Earth transmission (без relief source variants): `scene=earth&transmissionCameraQA=1` с теми же GPS-полями. Rocket Ring transmission QA: **точный** маршрут `scene=rocket&transmissionCameraQA=1&framePerf=1&lazyPrimaryTransmission=1` с теми же конечными `geoLat`/`geoHeight`/`geoLon`; кнопки «launchpad» (широта/высота из URL, долгота маршрута) и «orbital ring» (`0/0/200000` м) двигают тот же host-owned geographic free camera для отрицательной телеметрии подготовки с площадки к положительному попаданию в кольцо. Хост подключает apply/getStats в [`env/browser/app.js`](env/browser/app.js) для Earth; Rocket использует тот же контракт waypoint→`EngineGeographicView` без нового renderer API. Node-проверки: [`tests/geographic-camera-qa.test.mjs`](tests/geographic-camera-qa.test.mjs).

Лимиты и измеренный контекст (не приёмка FPS/визуала Rocket): при eager Glass на старте суммарно ~61,894 s до готовности specular; при lazy на launchpad Glass leaves не компилировались, specular готов; отдельный Chrome GPU observer 12/12 включая ring и второй eye — compile/classifier evidence, не кадр игры. Первого принятого «видимого» кадра Rocket в этой серии ещё нет; ускорение cold start не заявляется. Runtime-гейт negative→orbital hit остаётся OPEN до независимого браузерного прогона с observer/framePerf.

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

`pixelScale=2` уменьшает ширину и высоту внутреннего кадра вдвое — первичных пикселей становится примерно в четыре раза меньше. Апскейлер увеличивает этот кадр, но не восстанавливает автоматически все потерянные детали. Post AA обрабатывает контрастные края; фильтрация мелких текстур и процедурных узоров решает другую задачу. Motion blur должен зависеть от экранного перемещения за выдержку, а не от одной мировой скорости. Различайте частоту настоящих отрисованных кадров и частоту показа с FG: высокая вторая не доказывает дешёвый рендер или низкую задержку. В миссии `rocket` при ненулевом `#temporalBlend` хост сравнивает текущее состояние тяги с последним **принятым** реальным кадром: переход «огонь/line-light → cutoff» выставляет тот же `forceResetAccumulation`, что и смена настроек (сброс post history и motion correspondence), принудительный real frame вместо frame-gen skip; снимок освещения фиксируется только после успешного `presentFrame` без `skipSceneRender`, отброшенные кадры переход не глотают. Политика: [`applyRocketCutoffTemporalPolicy`](engine/game/rocket-rigid-layer.mjs) / [`acceptRocketPresentedIllumination`](engine/game/rocket-rigid-layer.mjs) в [`env/browser/app.js`](env/browser/app.js); CPU: [`tests/rocket-cutoff-presented-history.test.mjs`](tests/rocket-cutoff-presented-history.test.mjs). Дым не очищается и steady-state GPU не добавляется.

## Атмосфера и туман {#atmosphere-fog}

Назначение: рассеяние неба/воздуха, облачный слой и локальный туман леса.

- `#enableAtmosphere`, `#adaptiveAtmosphere` (+ `#adaptiveAtmosphereStatus`).
- `#atmosphereDensity`, `#atmosphereThickness`, `#atmosphereR`/`G`/`B`.
- Облака: `#enableCloudLayer`, `#cloudLayerBottom`/`Top`/`Density`, `#cloudTransportStatus`.
- Лесная трава (смежный env-контрол): `#forestGrass`.
- Отдельного checkbox «fog» в UI нет: локальный fog идёт из спецификации forest при `#enableAtmosphere` (пакет `render.localFog` в app.js) и прохода [`rhi/webgpu.js`](rhi/webgpu.js) / compose [`shaders/webgpu/local-fog-compose.mjs`](shaders/webgpu/local-fog-compose.mjs).

Поток: atmosphere-проход Pro Render; adaptive готовит reuse только для подходящих clear ground видов (текст UI). Compare: `#compareLeftAtmosphere` / `#compareRightAtmosphere`.

Метод: вдоль луча оцениваются плотность среды, поглощение/рассеяние и свет, дошедший от источника до точки выборки. Пропускание имеет вид `T = exp(-opticalDepth)`; итог объединяет ослабленный фон и добавленное рассеянное излучение. Туман — локальная среда с пространственной плотностью, поэтому влияет и на объекты, и на фон за ними. На длинных касательных путях у горизонта запросы видимости Солнца и рельефа могут стать особенно дорогими. См. [RGB-перенос](shaders/webgpu/ray-atmosphere-transport.js).

Опубликованный адаптивный путь атмосферы управляется `#adaptiveAtmosphere` (в основном индексе для Earth по умолчанию включён) и реально допускается только для подходящих видов: clear/dry, внутри оболочки, с достаточной оценкой покрытия планетой; в Rocket и вне условий остаётся канонический проход — это не глобальное отключение атмосферы и не ускорение произвольной сцены. Код: [поле переноса](shaders/webgpu/ray-aerial-field.js), [владелец GPU-ресурса](rhi/webgpu-aerial-field.js). Изолированный кандидат RGB-переноса (ещё не в релизе, отдельного элемента UI нет) пишет рассеяние в binding **10** и вторую четвертьную плоскость `rgba32float` передачи в binding **11**; resolve поля требует до **восьми** storage-текстур на stage (раньше контракт и лимит запроса устройства укладывались в **семь**), иначе подготовка поля отклоняется и кадр идёт каноническим проходом. Overlay QA HDR и CPU/Naga-проверки порта не заменяют принятый runtime HDR/FPS gate. Согласие глубины и нормалей само по себе не доказывает одинаковую видимость Солнца.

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

**Пол tangential damping на полу (стакан, experimental):** якорь в [`liquid-frame.wgsl`](shaders/compute/liquid-frame.wgsl) остаётся `0` (без патча — нулевая стоимость субстепа). В dense-браузере `glass-liquid` без `glassSurface=sparse` admission включает rate `12` 1/с при отсутствии query; `glassFloorWallDrag=0` — диагностический opt-out; `=1` оставляет явное включение (в т.ч. для sparse opt-in). При `glassSurface=sparse` без query rate остаётся `0`; `glassFloorWallDrag=1` — прежний sparse opt-in. Admission: [`engine/water/liquid-floor-wall-drag.mjs`](engine/water/liquid-floor-wall-drag.mjs); [`createGlassLiquidRuntime`](rhi/glass-liquid-runtime.mjs) один раз подставляет константу. Соседние opt-in не меняются: `glassCapillary=1`, `glassProfile=1`. Dense-pour witness [`tests/glass-pour-gpu.html`](tests/glass-pour-gpu.html) для A/B задаёт `glassFloorWallDrag=0|1` явно. Это модель диссипации границы, а не герметичная лужа, объём, native parity или измеренный foreground FPS. Нативный `glass-liquid` не поддерживается; нет UI-переключателя. CPU-контракт: `node --test tests/glass-pour-diagnostic.test.mjs tests/glass-host-startup.test.mjs`. GPU A/B dense pour — координатор; scoped witness на RTX 3060 Ti: A `surface=1` при `t≈5.26` с, B до `t≈6.46` с (клавиатура, без FPS-claim).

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
- Native Rocket ground light (источник CPU, не приёмка GPU): сцена `rocket` выбирает шейдерный профиль `world-dry-lit` (`ShaderProfile::WorldDryLit` в [`shader_profile.rs`](native/src/gfx/shader_profile.rs)) — сухая планетная геометрия с line-light loops, без Orbital Glass/WorldWater/relief. [`renderer.rs`](native/src/gfx/renderer.rs) вызывает [`pack_plume_exhaust_lights`](native/src/scene/mod.rs) для eye-relative line-light ABI (см. общий контракт координат сопел в пункте ниже). Переполнение `MAX_LINE_LIGHTS` (8) или nonfinite — fail-closed кадр. Контракт: `tests/rocket-native-exhaust-light-contract.test.mjs`. Нужен `node native/tools/assemble-shaders.mjs` для `ray-profiles/world-dry-lit/*` перед GPU-сборкой; окно/irradiance на платформе не доказаны этой правкой.
- Rocket plume smoke (общий Rust; QA-кандидат `91b17fd9c`, **не развёрнут**): частицы и finite-сегменты сопел в [`physics_wasm/src/rocket_plume.rs`](physics_wasm/src/rocket_plume.rs); затенение — `shade_smoke_particles_in_air` (HG, затмение Солнцом планетой, опциональная 8-точечная колонка воздуха). Браузер: [`rocket-plume-kernel.mjs`](engine/effects/rocket-plume-kernel.mjs) → WASM и premultiplied [`rocket-plume`](shaders/webgpu/rocket-plume.mjs); натив: [`NativeRigid::prepare_plume`](native/src/gfx/native_rigid.rs) → тот же Rust и [`PlumePass`](native/src/gfx/rocket_plume.rs) с общим `rocket-plume.wgsl`. **Координаты сопел и дыма (один раз):** `RocketPlume::lights` из shared state — сегменты в системе корпуса (относительно ЦМ); для затенения дыма `body_relative_plume_lights` возвращает координаты тела, Sun/atmosphere считаются в F64 с `eye` = камера − центр тела, на выходе billboard-пакета позиция частицы eye-relative; для Pro line-light buffer `pack_plume_exhaust_lights` берёт тот же body-relative снимок и переводит F64 body-local + позиция корпуса − eye → F32. **Солнце и атмосфера:** фактические поля кадра — нативный [`FrameState`](native/src/gfx/uniforms.rs) (`enable_sun`, `sun_dir`, `sun_intensity`; при `enable_atmosphere>0.5` — `atmosphere_thickness`, `atmosphere_density`), браузер — те же смыслы через `shade_particles_in_air` (`enableSun`, `sunDir`, `sunIntensity`, `enableAtmosphere`, `atmosphereThickness`, `atmosphereDensity`). **Cutoff:** [`GameRocket`](native/src/rocket.rs) zero-time refresh обнуляет тягу и `plume_lights`; радианс дыма становится тёмным HDR без сброса `opacity`, радиуса и времени жизни. CPU: `tests/rocket-smoke-lighting.test.mjs`, Rust `validate_frame_smoke_hdr_rgb_bounds` в `rocket_plume_gpu_tests.rs`, `prepare_plume_cutoff_smoke_stays_opaque` в `native_rigid.rs`. Headless plume shader: `tools/rocket-smoke-gpu.mjs` (WebGPU), `native_rocket_plume_gpu` с `AIR_GPU_BACKEND=vulkan|dx12` (ignored). **Нативная приёмка (кандидат, не deploy):** headless/сборочные Vulkan-контракты и CPU native regression — зелёные; focused Node **22 pass / 1 skip**. **Ограниченное оконное свидетельство cutoff (coordinator, ревизия `f3e1b8822`):** Windows native Jolt, Vulkan, RTX 3060 Ti, throttle **5%**; до cutoff (сим **7.2 s**) flame **80**, smoke **180**; после **E** — сим **10.6 s** flame **0** smoke **155**, сим **13.6 s** flame **0** smoke **65**, кадры продолжались; stderr **0** «Invalid plume particle» и **0** timed out/timeout (раньше у pre-HDR Vulkan witness было **2** и **33**). Это не контролируемый perf A/B, не ночь/высокий throttle, не заявление о полном восстановлении swapchain и не публикация. DX12 throttle-witness и обычная полная GPU-приёмка остаются открытыми. **Ограниченное QA-свидетельство cutoff в Chrome WebGPU (ревизия `b4bab1451`, не deploy):** Windows Chrome WebGPU; ночь (Солнце **−8°**), `#temporalBlend` **50%**, атмосфера ready, отражения ready/idle/idle; пауза, ручной **+1 s** тяга и **+1 s** coast; `#webgpuFrameGen` **выкл** — сим **3→4 s** flame on→off, smoke retains **32**; FG **вкл** — сим **5→6 s** flame on→off, smoke retains **48**; до cutoff яркая струя, после — чёрная; ошибок консоли **0**; на тёмном ночном кадре остаточный дым визуально почти не читается (счётчики retention доказывают сохранение; до cutoff preview показывал тёмный дым). Не тайминг первого кадра по скриншотам, не контролируемый FPS, не path tracing, не Mac и не публикация. Яркий «призрак» exhaust-line-light при temporal blend после cutoff в браузере закрыт host-логикой выше; Mac и ordinary web GPU/deploy gates остаются открытыми. Не volumetric smoke, не FPS/deploy gate.
- Стерео UI: `#stereo3d`, `#stereoSep` — side-by-side / immersive flag в пакете кадра, не SteamVR/WebXR-сессия.
- RHI status: `#rhiBackendStatus` (метка WebGPU в HTML).
- Native Planet overview + local DEM (кандидат, не deploy): обычная сцена `earth` без кольца, озера, леса и ракеты с shared authored DEM выбирает существующий профиль `world-dry-relief` (`ShaderProfile::for_scene` / [`shader_profile.rs`](native/src/gfx/shader_profile.rs)), тот же банк `overview-v1` и binding 18, что и Orbit. [`renderer.rs`](native/src/gfx/renderer.rs) грузит embedded overview, затем отдельно [`upload_terrain`](native/src/gfx/scene_buffers.rs) для local DEM и перед trace вызывает [`encode_surface_rebase`](native/src/gfx/scene_buffers.rs) как в production; Rocket/Lake/Forest/Lab и line-light fallback не меняются. Топологии без local DEM (например кастомный Planet без terrain) остаются на `world-dry`; line lights на Planet — `full`. Ray warmup ключится по полному `WarmupRequest { profile, actors, world_texture_role }` ([`ray_init.rs`](native/src/gfx/ray_init.rs)): orbit-world derivative AB включается только для `WorldTextureRole::OrbitWorldDerivativeAb` (сцена Orbit + тот же relief-профиль), Earth Planet с relief использует `Default` и обычный `load_for_scene`. Нативный planetary photo/point streaming, browser imagery ownership и window/runtime parity **не** входят в кандидат. CPU: `shader_profile` route tests; Node: `tests/native-scene-profile-export.test.mjs`, `tests/native-orbit-texture-derivative.test.mjs`; ignored GPU: `native_planet_overview_local_dem_coexistence_gpu` / `native_orbit_relief_trace_gpu` с `AIR_GPU_BACKEND=vulkan|dx12` (на RTX 3060 Ti Vulkan/DX12: дальний луч 104931.016 м с обзорным рельефом против 100000 м до сферы; ближний луч до локального DEM 30 м в обоих режимах, с переносом координат и без объектов, terrain identity; paired baseline/lifted overview не сдвигают local hit; допуски 20 m / 2 m).
- Нативное меню сцен (ревизия `a465f4e25`): [`ground_scene_menu.rs`](native/src/ui/ground_scene_menu.rs) повторяет порядок и тексты карточек веб-`#sceneMenu` (`earth`, `rocket`, `orbit`, `lake`, `lab-room`, `forest`; `glass-liquid` в списке, но не запускается). Тема GROUND (шрифты Oswald/Inter и фон) читается из выбранного корня ресурсов через [`platform/assets`](native/src/platform/assets.rs): явный `AIR_RESOURCE_ROOT` с каталогом `assets/`, иначе `assets/` рядом с исполняемым файлом; отладка может падать на дерево исходников, релиз — нет. Перед первым egui-проходом `UiLayer` вызывает `prepare_theme` (конструктор и prepass): egui применяет `set_fonts` только со следующего прохода, поэтому отложенная установка внутри отрисовки ломала первый кадр. Прокрутка карточек — вертикальный `ScrollArea`, как `#sceneMenu { overflow-y: auto }`. Локальная проверка: 18 Node зелёных, успешная release-сборка `native-jolt`, Windows Vulkan (RTX 3060 Ti) — первый кадр с веб-фоном/шрифтами, прокрутка, вход в Orbit и возврат в меню по `M`. Это не публикация веба и не приёмка установленного пакета; нативный Glass Liquid, полный паритет настроек и «холодный» старт не заявлены.

Лимиты: цель platform parity перечисляет независимые VR-маршруты (SteamVR, standalone headset, streaming); успешный SBS, Naga или наличие SDK не делают VR ready. Mobile/store acceptance не закрыты. Не утверждать feature parity native ↔ browser.

WebGPU — браузерный интерфейс GPU; native использует wgpu поверх доступного бэкенда. Общее описание сцены и шейдерные контракты уменьшают дублирование, но хост всё равно отвечает за окно, поверхность, ввод, жизненный цикл и особенности устройства. Код native: [renderer](native/src/gfx/renderer.rs), хост: [`lib.rs`](native/src/lib.rs). **Порядок swapchain (источник, не runtime-приёмка):** в `GpuRenderer::render` fallible Pro admission (trace capture, `encode_scene_fog_profiled`, post compute) завершается до `Surface::get_current_texture`; при ошибке admission — `Err(RenderError::Admission(_))` без acquire, `queue.submit`, `present`, `rigid.commit`/`character.commit`. После успешной admission — acquire как `RenderError::Acquire(wgpu::SurfaceError)`, blit/upscale на swapchain, UI, submit, commit CPU-owners и present. Порядок проходов scene→post→blit→UI не меняется; отказ acquire — fail-closed без present/commit. Контракт порядка и типов: `tests/native-surface-frame-admission.test.mjs`. **Политика хоста (CPU, не GPU-приёмка):** оба вызова `render` проходят через `finish_render_frame` → `apply_render_frame_error`. `FrameAdmission` логируется отдельно (kind + detail), без reconfigure swapchain и без пересоздания сцены. `Acquire(Timeout)` — пропуск кадра, reconfigure нет. `Acquire(Lost|Outdated)` — одна `reconfigure_for_current_window` по ненулевому `inner_size`, флаг `surface_recovery_pending` до успешного present или `Resized`; zero-sized окно — отложенное восстановление, без цикла. `Acquire(OutOfMemory|Other)` — диагностика в лог, автоматический restart устройства не выполняется. Android `suspended` по-прежнему вызывает `suspend_surface` (освобождение GPU/окна без сброса сцены). **Скрытая / нулевая поверхность (CPU):** `window_surface_non_drawable` в [`lib.rs`](native/src/lib.rs) — `Window::is_minimized() == Some(true)` или нулевой `inner_size`; потеря фокуса не считается скрытием; `Some(false)` и `None` при ненулевом размере остаются рисуемыми. Пока поверхность нерисуемая, `about_to_wait` не вызывает `update_frame` и не ставит `request_redraw`, вместо этого `surface_hidden_idle`: сброс `last_frame` (без догоняния gameplay после restore), `poll_ray_warmup`, `input.end_frame`; `ControlFlow::WaitUntil` с периодом **500 ms** как ограниченный fallback, если restore-событие пропущено. `RedrawRequested` не входит в `render`/`acquire`, даже если redraw уже в очереди. GPU, сцена и мир не сбрасываются; шаг Jolt/ракеты в скрытом режиме не выполняется (симуляция на видимом кадре без изменений). CPU-тесты: модуль `surface_hidden_tests` (Rust **2/2**); Node-проверки документации и порядка захвата поверхности на ревизии `3f6cdd4bd` — **10 из 10**. Не заявление о XR/mobile parity. **Ограниченное оконное свидетельство minimize/restore (ревизия `3f6cdd4bd`, coordinator, не deploy):** Windows native Jolt, сцена Rocket, Vulkan, RTX 3060 Ti; до сворачивания — первый реальный Rocket ray warmup (`poll_ray_warmup`); сворачивание своего окна — `is_minimized() == Some(true)` и **0×0**; **~2 s** скрытого режима — **0** успешных `present`, **10** наблюдаемых тиков `surface_hidden_idle` через `about_to_wait` (всплески при стартовых событиях, затем период **~500 ms**); счётчики — изолированная отладка (**не в интегрированном source**). Восстановление штатным winit-путём хоста; следующий реальный Rocket present, окно **Responding**, stderr **0** timeout. Не тепло/энергия/FPS, не DX12, не кросс-платформа и не заявление о потере драйвера; обычная полная GPU-приёмка minimize/restore остаётся открытой. Opt-in `AIR_FRAME_PROFILE=1`: CPU-слот **acquire** измеряет вызов захвата поверхности; **encode** складывает подготовку после персонажа и запись GPU-команд до и после захвата. Не заявление о полном восстановлении Vulkan swapchain после `Lost` на устройстве. CPU-тесты политики: `surface_acquire_policy` в [`lib.rs`](native/src/lib.rs). **Ограниченное оконное свидетельство late admission (ревизия `0aa42d859`, не deploy):** Windows native Jolt, сцена Rocket, Vulkan, RTX 3060 Ti; временная отладочная инъекция (**снята**) давала `Err` после Pro encode и **до** `get_current_texture`; на валидном кадре `present()` успешен. На интегрированном коде без инъекции runtime-приёмка swapchain recovery не закрыта. В полноценном XR нужны позы и проекции глаз от runtime, корректная подача кадров и контроллеры; простое деление экрана на два изображения этого не обеспечивает.

## Производительность и диагностика {#performance-diagnostics}

Подготовка отдельных шейдеров рельефа показывает состояния `queued`, `preparing`, `ready`, `error`, `cancelled` и сохраняет время очереди и подготовки. Это время включает работу хоста и создание pipeline, а не GPU-время кадра. Компактная метка продолжает показывать текущий этап после готовности ядра и отличает подготовленный банк от активного. Под той же строкой (свернуто по умолчанию) можно раскрыть список неизменяемых записей: сначала `preparation[]` целевого relief-банка (`getReliefSourceStatus`), плюс leaf-строки активного банка из `getActivePipelinePreparationStatus()` — во время компиляции canonical core или optional reflection (`compiling`/`error` по `base`/`glossy`/`indirect`) и terminal-строки с сохранёнными ms, пока RHI держит их в `activeBank.preparationSnapshot` (пустой или новый снимок сразу убирает pipeline-строки из HUD, без локального кэша). Без синтетических этапов вне этих снимков. Кнопка на панели, Enter/Space, прокрутка до 160px. Статус опрашивается не чаще одного раза в 200 мс. Раскрываемый checklist на обычных сценах без progressive core включается, если RHI экспортирует эти telemetry-методы (`shaderChecklistOnly`: только рельеф/отражение и список, без preview/canonical-core строк); пустая панель не показывается. Без обоих hooks хост выставляет seam `ordinary-rhi:shader-checklist-telemetry-unavailable`. Реализация: `rhi/webgpu-pro-pipelines.js`, `env/browser/progressive-core-status.mjs`, `env/browser/app.js`. Это диагностика, не ускорение FPS.

Назначение: ограничить частоту симуляции/кадра и снять локальный CPU-снимок настроек.

- `#targetFps` (`0` Unlimited, 30…144).
- HUD: `#fpsHud`, `#cameraHud`, `#clockHud`.
- Диагностика: `#downloadSceneDiagnostics`, `#sceneDiagnosticsStatus`, `#sceneDiagnosticsPrivacy` — локальный JSON по клику, без URL/query; CPU staging, не GPU readback ([`env/browser/scene-diagnostics.js`](env/browser/scene-diagnostics.js)). Поле `activePipelinePreparation` — одноразовый снимок подготовки leaf pipeline активного банка (`queued`/`preparing`/terminal, owner, elapsed по `performance.now`); отдельно от `getReliefSourceStatus().preparation` целевого рельефного банка. При общем pipeline cache стадии shader/pipeline не разделяются (`combined-cache`); без RHI значение явно `null`. Без URL, WGSL и сырых логов; не меняет расписание компиляции и не читает GPU ([`rhi/webgpu-pro-pipelines.js`](rhi/webgpu-pro-pipelines.js)).
- Compare split: `#compareMode` и left/right overrides; полнокадровый post остаётся глобальным.
- Opt-in GPU pass timing в RHI через query `gpuPassPerf` (код [`rhi/webgpu.js`](rhi/webgpu.js)) — инструмент разработки, не публичный бенчмарк сайта.

Лимиты: HUD FPS и download diagnostics не заменяют принятые runtime/image gates. Не копировать сырые логи, профили устройств или переписку в публичные статьи. Изолированные aerial/cost прогоны — evidence в internal docs, не «принятая производительность релиза».
