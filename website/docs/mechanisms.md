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

Опубликованный адаптивный путь атмосферы управляется `#adaptiveAtmosphere` (в основном индексе для Earth по умолчанию включён) и реально допускается только для подходящих видов: clear/dry, внутри оболочки, с достаточной оценкой покрытия планетой; в Rocket и вне условий остаётся канонический проход — это не глобальное отключение атмосферы и не ускорение произвольной сцены. Код: [поле переноса](shaders/webgpu/ray-aerial-field.js), [владелец GPU-ресурса](rhi/webgpu-aerial-field.js). Изолированный кандидат RGB-переноса (ещё не в релизе, отдельного элемента UI нет) пишет рассеяние в binding **10** и вторую четвертьную плоскость `rgba32float` передачи в binding **11**; resolve поля требует до **восьми** storage-текстур на stage (раньше контракт и лимит запроса устройства укладывались в **семь**), иначе подготовка поля отклоняется и кадр идёт каноническим проходом. Overlay QA HDR и CPU/Naga-проверки порта не заменяют принятый runtime HDR/FPS gate. Согласие глубины и нормалей само по себе не доказывает одинаковую видимость Солнца.

## Рельеф и снимки местности {#terrain-imagery}

Назначение: планетарный рельеф Earth и опциональный диагностический tile-слой.

- Повтор загрузки: `#terrainRetryBtn`; HUD `#terrainDebugHud`.
- Провайдер тайлов (не глобальный LOD-рельеф сцены): `#enableGoogleTerrainProvider`, `#googleMapsApiKey` (disabled placeholder), `#googleMapZoom`, `#terrainProviderStatus`, `#terrainProviderPreview`.

Поток: DEM/overview грузится отдельно от toggle провайдера; [планетарный поток рельефа](engine/terrain/planet-relief-stream.mjs) и [браузерный владелец](env/browser/terrain-stream.js) управляют готовностью данных. Диагностический провайдер normal/terrarium не равен основному покрытию поверхности и не превращает его в Google Maps.

**Три слоя геоданных (не смешивать):** (1) **NASA BMNG** — глобальный **цвет** поверхности, indexed-пирамида **z1–7**, исходник порядка 500 m ([`engine/world/bmng-source.mjs`](engine/world/bmng-source.mjs)); там, где нет региональных фото, остаётся родитель BMNG. (2) **ESA WorldCover annual-v3** — **региональные фотоснимки** мельче BMNG по footprint и demand ([`engine/world/worldcover-source.mjs`](engine/world/worldcover-source.mjs), same-origin `/world-data/imagery-detail/worldcover-annual-v3`); не заменяет глобальный BMNG и **не** задаёт высоты. (3) **NOAA ETOPO 2022 60″** — **высоты** (вертикаль EGM2008), глобальный overview плюс fine-окна 2×2 ETOPO60 (~1.85 km) ([`engine/terrain/etopo-source.mjs`](engine/terrain/etopo-source.mjs), [`engine/terrain/fine-relief.mjs`](engine/terrain/fine-relief.mjs)). Цвет (binding 5) и рельеф идут разными контрактами; фильтрация BMNG не создаёт уличную деталь.

**Управление детализацией рельефа (URL, не отдельный checkbox):** [`env/browser/scene-location.js`](env/browser/scene-location.js) `reliefPolicy` принимает только `0`/`1`: `globalRelief` (Earth/Orbit по умолчанию вкл., lab/forest — выкл.), `fineRelief` (только при global, сцены Earth/Orbit), `pointRelief` (камерное point-поле **высот** при включённом fine; [`env/browser/app.js`](env/browser/app.js) передаёт `pointDetail` в `createCameraStream` / `createStream`). **Point** — локальные высоты Copernicus GLO-30 поверх ETOPO ([`engine/terrain/relief-interests.mjs`](engine/terrain/relief-interests.mjs)), не WorldCover и не «переключатель фото». В Orbit `protectPrimary` для actor-primary отключён (`sceneMode !== 'orbit'`).

**Ограниченная публичная верификация (main-based QA port):** не обещает полное глобальное покрытие, стабильный FPS или готовность каждого регионального провайдера. Координатор подтвердил HTTPS bytes: BMNG — **11 файлов / 232832 байт** (узкий HTTP-срез, не полная пирамида); ETOPO — **закреплённый manifest** и **восемь** sample-тайлов ([`tools/verify-etopo-release.mjs`](tools/verify-etopo-release.mjs)); CPU допускает **четыре** реальных ETOPO fine-тайла на антимеридиане (2×2 окно `fineReliefPlan` с wrap колонок, живой CPU-тест в точке 2° с. ш., 179.99° в. д.; отдельные фикстуры в [`tests/fine-relief.test.mjs`](tests/fine-relief.test.mjs)); WorldCover — один готовый **Moscow z12** (12/4952/779), SHA PNG совпадает с metadata ([`tools/verify-world-data-release.mjs`](tools/verify-world-data-release.mjs)). **SWISSIMAGE** (`swissimage-v1`): один **HEAD 404** на неподготовленный тайл доказывает только отсутствие **этого** тайла, не глобальную готовность Swiss. Отдельно от mobile/Android inventory и fail-closed отказа подставлять нулевой рельеф там, где требуется фактическая высота — **не** заявление о публикации native Earth relief.

**Browser BMNG cross-LOD (loopback QA):** на `127.0.0.1`/`localhost` с `framePerf=1&bmngAtomicInactiveLayer=1` terrain binding 5 — двухслойный array; standby грузится в неактивный физический слой, `FrameUniforms` **528 B** (`bmngTerrainBlend` @496, `bmngTerrainSecondaryBounds` @512). Без флагов — прежнее поведение (слой 0, хвост нулевой). Переход между соседними зумами BMNG допускает cross-level standby только при строгом положительном пересечении lat/lon окон: `bmngImageryBoundsOverlap` в `env/browser/planet-imagery.mjs` сначала выравнивает целые 360°-сдвиги по центрам незавёрнутых longitude-интервалов (как у 2×2 imagery plans у линии перемены дат), затем проверяет `<` на обеих осях; нулевая площадь и нечисла отвергаются. **Согласование demand/weight (opt-in):** `engine/world/bmng-footprint-lod.mjs` повторяет полосы posting RHI; `env/browser/app.js` передаёт nadir footprint и радиус тела в `planetImagery.update` до выбора окна; при `bmngFootprintLodOptIn` indexed demand сравнивает nadir footprint с posting текущего опубликованного зума (`posting/2^Z`): жёсткий catch-up на соседних ступенях пирамиды, в interior — соседний зум для cross-standby (`7→6` при `foot≥pubFoot`, `6→7` при `foot≤pubFoot`); симметричный deadband `|log₂(foot/pubFoot)|≤0.0011` удерживает primary у posting после terminal promote (совместимо с RHI `promote≥0.999` / `cancel≤0.0001`), без отдельного `pivotHoldPublished`; cross-inactive только при открытом весе. Источники: `rhi/webgpu-textures.js`, `shaders/webgpu/ray-scene.js`, `env/browser/planet-imagery.mjs`, `engine/world/bmng-footprint-lod.mjs`.

Рельеф задаёт высоты, а снимки — цвет поверхности: это разные наборы данных и разные уровни детализации. В локальных областях используются более подробные данные; вне их нужна родительская планетарная поверхность, а не висящая плоскость. Большие мировые координаты не следует бездумно передавать в float32: физика и рендер используют локальные представления и привязки. Детализация должна зависеть от видимой ошибки и доступного бюджета, но наличие стриминга не означает завершённую оптимизацию каждого масштаба.

В обычной публичной сборке Earth terrain binding 5 ([`shaders/webgpu/ray-header.js`](shaders/webgpu/ray-header.js)): `texture_2d_array<f32>` с одним активным слоём (`TERRAIN_IMAGERY_LAYER = 0`); mip строится для слоя 0. Двухслойный BMNG crossfade в production browser **не** включён — только foundation ABI и loopback QA выше; native — см. ниже.

**Native indexed NASA BMNG (Earth/Orbit, QA port, не production rollout):** CPU-адмиссия — `native/src/world/indexed_bmng_imagery.rs`; residency и офф-рендер decode — `indexed_bmng_imagery_residency*.rs`; gfx — `indexed_bmng_imagery_residency_host.rs` + `renderer.rs`. **По умолчанию** — один 1024² слой: `bmng_terrain_array_layer_count`, `SceneTextures::minimal`, `DecodedSceneTextures::upload` не читают env (Lab/Rocket warmup тоже один слой). **Opt-in cross-LOD:** оба env-флага **и** установленный pack **и** Earth/Orbit — два слоя через `bootstrap_textures_for_scene`, `upload_with_terrain_layers` и поле `WarmupRequest::terrain_array_layers` (ключ кэша warmup); хост включает blend только если у живой texture два слоя. Иначе один слой, нулевой хвост 528 B. **Cross-LOD runtime:** `AIR_BMNG_TERRAIN_BLEND=1` **и** `AIR_NATIVE_BMNG_CROSS_LEVEL_BLEND=1` — два физических слоя D2Array только на Earth/Orbit; соседние зумы грузятся в inactive layer, demand и weight используют один nadir footprint (body radius, FOV, internal render height), симметричные posting-полосы как `engine/world/bmng-footprint-lod.mjs`; promote при weight ≥0.999, cancel ≤0.0001; anti-meridian overlap через `bmng_imagery_bounds_overlap` / `bmng_geodetic_within_bounds`; при активном cross-LOD совпадающие window key и безвредный сдвиг ключа внутри geographic-покрытия пары → `drain_interest` без decode; выход за пару — CPU-only сброс standby (без записи inactive layer), primary сохраняется до публикации/overview, новый spatial demand через nonblocking worker; optical cancel реплеит `drain_interest`; stale decode после инвалидации не публикует cross-inactive (**не заявлять shipped** без env+device); `ReplacePrimaryLayer0` в idle публикует weight=0 **и** фактический physical layer (+10 в `bmngTerrainBlend.x`), не нулевой хвост 528 B; третий запрос поверх visible layer не пишется. **Два read-only корня:** абсолютный `AIR_NATIVE_BMNG_DATA_ROOT` — только пирамида `tiles-lod`; упакованный overview — spawn quartet в repo (`native_packaged_imagery_root`), без жёсткой привязки к диску QA. Без env — оба сходятся к упакованному корню. Смена окна по надиру камеры (body-fixed). Один decode, non-blocking drain. CPU `native_publication_path_updates_terrain_tile_and_layer0_cpu` связывает внешний BMNG и packaged overview; GPU HDR `native_publication_changes_hdr_primary_center` требует env + `AIR_GPU_BACKEND`, device через `ProTransportPass::required_features()` / `aggregate_limits()`, сравнение before/inside/outside — не паритет с браузерным atomic crossfade. **QA main-port (CPU, без обязательного GPU readback):** после `rebind_after_texture_swap` gfx-host сбрасывает cross-standby CPU-only (`invalidate_cross_standby_after_texture_rebind`), публикует idle blend с **фактическим physical-primary** (`pack_bmng_terrain_blend(0, primary_physical)`), не нулевой хвост 528 B — [`indexed_bmng_imagery_residency_host.rs`](native/src/gfx/indexed_bmng_imagery_residency_host.rs), witness `texture_rebind_invalidation_clears_ready_standby_preserves_resident_primary` / `replace_primary_blend_encodes_physical_layer_not_zero_tail` в [`indexed_bmng_imagery_residency.rs`](native/src/world/indexed_bmng_imagery_residency.rs). Ожидаемые gates пакета: **19** Rust residency tests, `cargo check --tests`, **42** сфокусированных JS-проверки BMNG/imagery seam; ignored GPU rebind/HDR readback — fail-closed, в этом batch **не** запускались. Не путать с отдельными mobile zero-fallback линиями и **не** считать opt-in native cross-LOD выпущенной Earth-функцией.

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
- Стерео UI: `#stereo3d`, `#stereoSep` — side-by-side / immersive flag в пакете кадра, не SteamVR/WebXR-сессия.
- RHI status: `#rhiBackendStatus` (метка WebGPU в HTML).
- Нативное меню сцен (ревизия `a465f4e25`): [`ground_scene_menu.rs`](native/src/ui/ground_scene_menu.rs) повторяет порядок и тексты карточек веб-`#sceneMenu` (`earth`, `rocket`, `orbit`, `lake`, `lab-room`, `forest`; `glass-liquid` в списке, но не запускается). Тема GROUND (шрифты Oswald/Inter и фон) читается из выбранного корня ресурсов через [`platform/assets`](native/src/platform/assets.rs): явный `AIR_RESOURCE_ROOT` с каталогом `assets/`, иначе `assets/` рядом с исполняемым файлом; отладка может падать на дерево исходников, релиз — нет. Перед первым egui-проходом `UiLayer` вызывает `prepare_theme` (конструктор и prepass): egui применяет `set_fonts` только со следующего прохода, поэтому отложенная установка внутри отрисовки ломала первый кадр. Прокрутка карточек — вертикальный `ScrollArea`, как `#sceneMenu { overflow-y: auto }`. Локальная проверка: 18 Node зелёных, успешная release-сборка `native-jolt`, Windows Vulkan (RTX 3060 Ti) — первый кадр с веб-фоном/шрифтами, прокрутка, вход в Orbit и возврат в меню по `M`. Это не публикация веба и не приёмка установленного пакета; нативный Glass Liquid, полный паритет настроек и «холодный» старт не заявлены.

Лимиты: цель platform parity перечисляет независимые VR-маршруты (SteamVR, standalone headset, streaming); успешный SBS, Naga или наличие SDK не делают VR ready. Mobile/store acceptance не закрыты. Не утверждать feature parity native ↔ browser.

WebGPU — браузерный интерфейс GPU; native использует wgpu поверх доступного бэкенда. Общее описание сцены и шейдерные контракты уменьшают дублирование, но хост всё равно отвечает за окно, поверхность, ввод, жизненный цикл и особенности устройства. Код native: [renderer](native/src/gfx/renderer.rs). В полноценном XR нужны позы и проекции глаз от runtime, корректная подача кадров и контроллеры; простое деление экрана на два изображения этого не обеспечивает.

## Производительность и диагностика {#performance-diagnostics}

Подготовка отдельных шейдеров рельефа показывает состояния `queued`, `preparing`, `ready`, `error`, `cancelled` и сохраняет время очереди и подготовки. Это время включает работу хоста и создание pipeline, а не GPU-время кадра. Компактная метка продолжает показывать текущий этап после готовности ядра и отличает подготовленный банк от активного. Под той же строкой (свернуто по умолчанию) можно раскрыть список неизменяемых записей: сначала `preparation[]` целевого relief-банка (`getReliefSourceStatus`), плюс leaf-строки активного банка из `getActivePipelinePreparationStatus()` — во время компиляции canonical core или optional reflection (`compiling`/`error` по `base`/`glossy`/`indirect`) и terminal-строки с сохранёнными ms, пока RHI держит их в `activeBank.preparationSnapshot` (пустой или новый снимок сразу убирает pipeline-строки из HUD, без локального кэша). Без синтетических этапов вне этих снимков. Кнопка на панели, Enter/Space, прокрутка до 160px. Статус опрашивается не чаще одного раза в 200 мс. Раскрываемый checklist на обычных сценах без progressive core включается, если RHI экспортирует эти telemetry-методы (`shaderChecklistOnly`: только рельеф/отражение и список, без preview/canonical-core строк); пустая панель не показывается. Без обоих hooks хост выставляет seam `ordinary-rhi:shader-checklist-telemetry-unavailable`. Реализация: `rhi/webgpu-pro-pipelines.js`, `env/browser/progressive-core-status.mjs`, `env/browser/app.js`. Это диагностика, не ускорение FPS.

**Целевой relief-банк (`getReliefSourceStatus`, [`rhi/webgpu-pro-pipelines.js`](rhi/webgpu-pro-pipelines.js)):** RHI держит отдельные pipeline-банки по capability (`full`, `single-point-v3`, `point-pair-v3-v4`, …). Поля снимка: `current` (активный банк), `requested` (запрошенный lease), `state` — `ready` только когда активный банк совпадает с целевым и выполнены условия публикации; иначе `prepared` (все обязательные pass'ы скомпилированы на целевом банке, но он ещё не активен), `compiling`, `queued`, `error` или `unrequested`. Terminal-строка в checklist ≠ `state: ready`. `waitingFor` указывает блокировку первого transmission-наблюдения или foreground-кадра. Публикация пакета и смена capability идут через `prepareReliefSourceCapability` / data transaction в [`rhi/webgpu.js`](rhi/webgpu.js) (commit меняет `activeBank` и bind-группы вместе). Явные переопределения для QA доступны только на loopback с `framePerf=1&reliefSourceCohorts=1`; подходящая обычная сцена может выбрать адаптивный банк по пакету без этих флагов ([`env/browser/relief-source-policy.mjs`](env/browser/relief-source-policy.mjs)). См. также [`engine/terrain/relief-source-capability.mjs`](engine/terrain/relief-source-capability.mjs).

Назначение: ограничить частоту симуляции/кадра и снять локальный CPU-снимок настроек.

- `#targetFps` (`0` Unlimited, 30…144).
- HUD: `#fpsHud`, `#cameraHud`, `#clockHud`.
- Диагностика: `#downloadSceneDiagnostics`, `#sceneDiagnosticsStatus`, `#sceneDiagnosticsPrivacy` — локальный JSON по клику, без URL/query; CPU staging, не GPU readback ([`env/browser/scene-diagnostics.js`](env/browser/scene-diagnostics.js)). Поле `activePipelinePreparation` — одноразовый снимок подготовки leaf pipeline активного банка (`queued`/`preparing`/terminal, owner, elapsed по `performance.now`); отдельно от `getReliefSourceStatus().preparation` целевого рельефного банка. При общем pipeline cache стадии shader/pipeline не разделяются (`combined-cache`); без RHI значение явно `null`. Без URL, WGSL и сырых логов; не меняет расписание компиляции и не читает GPU ([`rhi/webgpu-pro-pipelines.js`](rhi/webgpu-pro-pipelines.js)).
- Compare split: `#compareMode` и left/right overrides; полнокадровый post остаётся глобальным.
- Opt-in GPU pass timing в RHI через query `gpuPassPerf` (код [`rhi/webgpu.js`](rhi/webgpu.js)) — инструмент разработки, не публичный бенчмарк сайта.

Лимиты: HUD FPS и download diagnostics не заменяют принятые runtime/image gates. Elapsed в shader-checklist и boot history — compile/host, не медиана GPU encoder/pass и не доказательство холодного старта между сессиями; opt-in `gpuPassPerf` ([`rhi/webgpu.js`](rhi/webgpu.js)) — разработческий, не публичный бенчмарк. Не копировать сырые логи, профили устройств или переписку в публичные статьи. Изолированные aerial/cost прогоны — evidence в internal docs, не «принятая производительность релиза».
