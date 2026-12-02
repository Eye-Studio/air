# Air Engine: устройство и настройки

<!-- Native Windows demo packaging only; not a browser setting or web runtime asset. -->
Обычная упаковка Windows-демо по умолчанию копирует проверенные lossless PNG и урезанный `manifest.json` (`png-only`) из нативного pinned-каталога `native/release-assets/orbit-world-texture-derivatives/` в пакетный подкаталог `assets/orbit-world-texture-derivatives/`. Этот pinned-каталог не входит в web runtime. Флаг `--orbit-jpeg-only` оставляет только авторские JPEG; `--orbit-derivatives-dir` по-прежнему подставляет проверенный абсолютный QA-export. Опционально `--bmng-tiles-lod <абсолютный каталог проверенной пирамиды tiles-lod>` (`tools/bmng-pyramid-pack.mjs`) перед копированием кладёт полный pinned-pack v3 только в `assets/world/imagery/nasa-bmng-august/tiles-lod` рядом с `GROUND.exe`, без увеличения размера пакета по умолчанию; пересекающиеся пути отбраковываются; в отчёте CLI/manifest — суммарные файлы/байты пирамиды плюс отдельные счётчики JPEG (как в `verifyBmngPyramidPack`), без списка ~43k тайлов и без абсолютного каталога-источника. При отсутствии или ошибке PNG нативный runtime откатывается к JPEG. Браузер и обычные игровые настройки не меняются. Внутренние отчёты: [orbit Windows demo PNG package](docs/orbit-windows-demo-png-package-2026-11-29.md), [native indexed BMNG](docs/native-indexed-bmng-imagery-2026-11-30.md).

Публичное описание механизмов Air Engine. Контролы сверены с [index.html](index.html), [реестром настроек](engine/settings-registry.js) и [браузерным хостом](env/browser/app.js). Значения в HTML — начальное состояние интерфейса: сохранённые предпочтения и допуск текущей сцены могут его изменить. Наличие реализации не означает завершённую проверку качества и скорости на всех устройствах.

## Архитектура {#architecture}

Назначение: один кадр Pro Render в браузере через WebGPU RHI; сцена и настройки собираются на CPU, GPU выполняет compute/фрагментные проходы.

- Меню сцен: `#sceneMenu`, карточки `data-scene-id` (`earth`, `rocket`, `orbit`, `lake`, `lab-room`, `forest`, `glass-liquid`).
- Панель `#controls` / `#settingsBtn`; вкладки `data-settings-tab`.
- Реестр привязок: [`engine/settings-registry.js`](engine/settings-registry.js); хост кадра: [`env/browser/app.js`](env/browser/app.js), презентер [`env/browser/presenter.js`](env/browser/presenter.js).
- Порядок Pro Render (манифест): `trace → direct → glass → specular → glossy → indirect → atmosphere → output` в [`shaders/webgpu/ray-pass-manifest.js`](shaders/webgpu/ray-pass-manifest.js); диспетчер [`rhi/webgpu.js`](rhi/webgpu.js).

При блокирующей загрузке WebGPU строка `Pro Render · core passes` показывает текущий проход (например, `directPrepare`). Таймер относится ко всей фазе, а не к отдельному шейдеру. Это диагностика: порядок компиляции, процент загрузки и качество кадра не меняются. Источники: [`boot-progress.js`](env/browser/boot-progress.js) и [`webgpu-pro-pipelines.js`](rhi/webgpu-pro-pipelines.js).

В тестируемой браузерной сборке орбита сначала показывает помеченный Preview с геометрией, а после готовности базового графа переключается на штатное освещение. Сухая орбита выбирает профиль `regional-v1` до загрузки обзорного рельефа; пакет проверяется перед публикацией. Для диагностики `progressiveCore=0` отключает Preview, а `reliefSourceCohorts=0` возвращает полный профиль рельефа. Проверен запуск Chrome с ETOPO, стеклом и отражениями; спуск к детальному рельефу и ускорение холодного старта не подтверждены. Источники: [`app.js`](env/browser/app.js), [`relief-source-policy.mjs`](env/browser/relief-source-policy.mjs).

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

<!-- Build-only native shader export; not a browser setting or shipped runtime default. -->
Нативная сборка поддерживает экспериментальный compile-time QA-экспорт слияния hard/sampled веток `directionalShadow` только для профиля `world-dry-relief` в модулях `glass-solar-lighting.wgsl` и `specular-solar-lighting.wgsl` (`AIR_NATIVE_DIRECTIONAL_SHADOW_QA=1` в `native/tools/assemble-shaders.mjs`). По умолчанию флаг выключен и байты совпадают с браузерным shared WGSL; совмещение с `AIR_GLASS_SKY_STAGE=1` или `AIR_NATIVE_RECONSTRUCTED_GLASS_QA=1` запрещено. Это подготовка A/B (фиксированный кадр Orbit, медианы стадий Glass/Specular в миллисекундах, не FPS), а не публичная настройка и не заявка об ускорении в игре.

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

## Рельеф и снимки местности {#terrain-imagery}

Назначение: планетарный рельеф Earth и опциональный диагностический tile-слой.

- Повтор загрузки: `#terrainRetryBtn`; HUD `#terrainDebugHud`.
- Провайдер тайлов (не глобальный LOD-рельеф сцены): `#enableGoogleTerrainProvider`, `#googleMapsApiKey` (disabled placeholder), `#googleMapZoom`, `#terrainProviderStatus`, `#terrainProviderPreview`.

Поток: DEM/overview грузится отдельно от toggle провайдера; [планетарный поток рельефа](engine/terrain/planet-relief-stream.mjs) и [браузерный владелец](env/browser/terrain-stream.js) управляют готовностью данных. Диагностический провайдер normal/terrarium не равен основному покрытию поверхности и не превращает его в Google Maps.

Рельеф задаёт высоты, а снимки — цвет поверхности: это разные наборы данных и разные уровни детализации. В локальных областях используются более подробные данные; вне их нужна родительская планетарная поверхность, а не висящая плоскость. Большие мировые координаты не следует бездумно передавать в float32: физика и рендер используют локальные представления и привязки. Детализация должна зависеть от видимой ошибки и доступного бюджета, но наличие стриминга не означает завершённую оптимизацию каждого масштаба.

Лимиты: filehost/ETOPO fallback и тонкий streaming — отдельные runtime gates; полный глобальный LOD/imagery parity не утверждается. Не публиковать адреса LAN/учётки ключей.

### Не в поставке — native ETOPO overview QA

Экспериментальный проход `AIR_NATIVE_OVERVIEW_CELL_TRACE=1` доступен в QA-сборке Windows только для сцены «Планета», вместе с `AIR_PLANET_GLOBAL_RELIEF=1` и пакетом ETOPO overview-v1. Для почти касательных лучей у поверхности он оценивает шаг по высотам внутри одной ячейки, а у её границ использует исходную оценку. Лимит шагов не увеличен. Совместный запуск с `AIR_NATIVE_INDEXED_BMNG_IMAGERY=1` проверен на Vulkan: геометрия рельефа и спутниковая текстура включаются независимо. Это не настройка релиза и не обещание улучшения FPS. Исходник: [`overview-relief-cell.wgsl`](shaders/webgpu/overview-relief-cell.wgsl).

Обычный Planet по умолчанию без изменений: `WorldDry` и локальный DEM, без глобального overview. Opt-in только native: `AIR_PLANET_GLOBAL_RELIEF=1` допускает встроенный ETOPO overview на Planet QA-пути (frame transaction до первого primary capture). Отдельные opt-in GPU-gates: `AIR_NATIVE_EARTH_OVERVIEW_RELIEF_GPU=1` (два геодезических depth-луча north/equator, OFF→ON vs записанные высоты ETOPO) и `AIR_NATIVE_EARTH_OVERVIEW_RELIEF_BENCH=1` (тот же OFF→ON seam, primary-only `640×400`, encoder timestamps). Исходники: [`orbit_fixed_frame_gpu_tests.rs`](native/src/gfx/orbit_fixed_frame_gpu_tests.rs), [`renderer.rs`](native/src/gfx/renderer.rs), [`default_relief.rs`](native/src/world/default_relief.rs), [`shader_profile.rs`](native/src/gfx/shader_profile.rs). Существующие compile/GPU: harness собирается (primary-only, без Reflections/Glass); на RTX 3060 Ti Vulkan при фоновой нагрузке GPU median OFF→ON +0.266 ms (16 samples на плечо; fixed primary, не full-scene FPS). Не satellite imagery и не заявление о FPS всей сцены.

### Не в поставке — native Earth spawn satellite (bounded)

Opt-in только Windows/native Planet: `AIR_NATIVE_EARTH_SATELLITE_IMAGERY=1` при геодезическом спросе камеры внутри фиксированного z7 окна 2×2 (`imageryWindowAt(23, 0, 7)`) асинхронно допускает **одно** проверенное NASA Blue Marble Next Generation из постоянных файлов `assets/world/imagery/nasa-blue-marble/7/{127,128}/{47,48}.jpg` с manifest SHA (`manifest.json`); склеивает 1024× RGBA atlas, mip-цепочку и публикует `terrain_tile` в том же ABI, что браузер (`shaders/webgpu/ray-scene.js`, `[latMax, lonMin, lonMax, latMin]`). Окно соответствует `imageryWindowAt(23, 0, 7)` в `engine/world/planet-imagery-window.mjs` (дескриптор упаковки: [`earth-spawn-imagery-contract.mjs`](tools/helpers/earth-spawn-imagery-contract.mjs)). Вне окна или без opt-in остаётся глобальный parent (`earth_bmng_august_16384.jpg`) и `terrain_tile = 0` (ветка child в WGSL выключена); публикация atlas+`terrain_tile` — на границе кадра (только upload/mips; `MipmapPass` компилируется на `ray-warmup`, не на render-потоке при первой публикации), без перегрева пайплайна. Обычный Windows demo package **не** включает эти JPEG; флаг `--earth-spawn-imagery` в [`native-demo-package.mjs`](tools/native-demo-package.mjs) копирует только `manifest.json` и четыре JPEG (без bulk-копии дерева imagery). Не использует cooked `nasa-bmng-august/tiles`, WMS-fragment derivation, ESA/worldcover и не заявляет runtime GPU proof. Orbit/Lab/Rocket без изменений. Исходники: [`earth_spawn_imagery.rs`](native/src/world/earth_spawn_imagery.rs), [`earth_spawn_imagery_residency.rs`](native/src/world/earth_spawn_imagery_residency.rs), [`earth_spawn_imagery_residency_host.rs`](native/src/gfx/earth_spawn_imagery_residency_host.rs), [`ray_init.rs`](native/src/gfx/ray_init.rs), [`textures.rs`](native/src/gfx/textures.rs), [`renderer.rs`](native/src/gfx/renderer.rs). Детали: [native-earth-spawn-imagery-2026-11-30.md](docs/native-earth-spawn-imagery-2026-11-30.md).

### Не в поставке — native indexed BMNG camera window (bounded)

Прецедент включения (без новых настроек): `AIR_NATIVE_INDEXED_BMNG_IMAGERY=0` всегда выключает (в том числе авто и внешний корень); `=1` включает для Earth/Rocket/Orbit; абсолютный `AIR_NATIVE_BMNG_DATA_ROOT` при незаданном флаге — то же для I/O BMNG; иначе **авто** при первом входе в Earth/Orbit — один probe pinned `manifest.json` под resolved resource root в `assets/world/imagery/nasa-bmng-august/tiles-lod` (≤64 KiB, без JPEG на старте, без повтора при ошибке). Lab и прочие сцены не probe. Нет pack — coarse parent, без spawn warmup compile. Доступно в native Earth/Rocket/Orbit (при `AIR_NATIVE_EARTH_SATELLITE_IMAGERY` побеждает indexed BMNG). Камера выбирает окно 2×2 на уровне z1–z7 по размеру пикселя на поверхности. Гистерезис 10% стабилизирует выбор уровня; старый атлас остаётся видимым до публикации нового. **Одно** off-frame допущение за раз (scene activation + grid anchor), установленный `assets/world/imagery/nasa-bmng-august/tiles-lod` (pinned manifest v3), склейка 2048² RGBA и публикация `terrain_tile` через тот же spawn upload ABI, без нового WGSL. Два сбоя на ключ окна — без поминутного retry до rebind сцены; вне окна / без pack — coarse parent. Исходники: [`indexed_bmng_imagery.rs`](native/src/world/indexed_bmng_imagery.rs), [`indexed_bmng_imagery_residency.rs`](native/src/world/indexed_bmng_imagery_residency.rs), [`indexed_bmng_imagery_residency_host.rs`](native/src/gfx/indexed_bmng_imagery_residency_host.rs). Контракт: [`indexed-bmng-imagery-contract.mjs`](tools/helpers/indexed-bmng-imagery-contract.mjs). [native-indexed-bmng-imagery-2026-11-30.md](docs/native-indexed-bmng-imagery-2026-11-30.md). Нет LRU multi-window, GPU-тест на RTX 3060 Ti (Vulkan и DX12) подтвердил переход z7 → z6 → z7 без кадра с обзорной текстурой. Интерактивный спуск и FPS этим тестом не проверялись.

Отдельное хранилище для Windows: абсолютный `AIR_NATIVE_BMNG_DATA_ROOT` меняет только корень индексированного BMNG. Внутри нужен тот же путь `assets/world/imagery/nasa-bmng-august/tiles-lod`. Проверки контрольных сумм сохраняются; остальные ресурсы игры остаются на прежнем месте. Переключатель не загружает файлы, а неполный пакет покрывает только установленные окна. Полная offline-пирамида в каталог установки демо — только через `node tools/native-demo-package.mjs … --bmng-tiles-lod <absolute tiles-lod>` ([`native-bmng-pyramid-stage.mjs`](tools/helpers/native-bmng-pyramid-stage.mjs)); без флага демо-пакет не включает tiles-lod.

### Не в поставке — Windows demo DXC redistributable pair (bounded)

Обычный Windows demo package **не** копирует DXC и не ищет Windows SDK. Opt-in: `node tools/native-demo-package.mjs … --dxc-runtime-dir <absolute-redist-directory>` ([`native-dxc-pair-stage.mjs`](tools/helpers/native-dxc-pair-stage.mjs)) — вызывающая сторона указывает **доверенную** пару из одного redistributable-каталога: `dxcompiler.dll` и `dxil.dll` как обычные x64 PE32+ DLL (флаг `IMAGE_FILE_DLL`), с ограничением размера. Оба файла читаются и хэшируются **до** создания каталога вывода; затем записываются **рядом** с `GROUND.exe` под теми же именами, что ожидает `dxc_discovery::required_pair` в [`dxc_discovery.rs`](native/src/gfx/dxc_discovery.rs) (приоритет packaged exe directory над SDK). `package-manifest.json` хранит только `dxcRuntimePair.files[{name,bytes,sha256}]`, без абсолютных путей источника; `publicationReady` остаётся `false`. Без флага на DX12 wgpu может выбрать FXC fallback (`native/src/gfx/instance.rs`) — это не заявление о чистой машине или правах на redistribution. Нет автозагрузки SDK, скачивания, смены default и release approval.

Локальный HTTPS-сервер может читать ту же пирамиду через абсолютный `AIR_WEB_BMNG_DATA_ROOT`. Меняются только запросы манифестов, индексов и JPEG BMNG; остальные ресурсы обслуживаются как обычно. Переключатель проверяет манифест при запуске, но не устанавливает недостающие тайлы.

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
- Нативный desktop CLI (не browser/Android/iOS и не env): `gl-native --scene orbit` сразу вызывает тот же вход загрузки сцены, что и кнопка меню. Допустимые стабильные id: `earth`, `lab-room`, `orbit`, `lake`, `rocket`, `forest` ([`native/src/cli.rs`](native/src/cli.rs), [`native/src/scene/mod.rs`](native/src/scene/mod.rs)). Без флага остаётся обычное меню. **Opt-in VR (Windows, сборка `openxr-vulkan`):** `gl-native --vr` или `gl-native --vr --scene lab-room` обходит winit и запускает [`gfx/openxr_gameplay_host.rs`](native/src/gfx/openxr_gameplay_host.rs) — загрузчик OpenXR без записи в реестр, сцена по умолчанию lab-room, один gameplay action set с левым thumbstick `VECTOR2F` (suggest только для Oculus Touch, Valve Index и Microsoft motion controller на константном пути `/user/hand/left/input/thumbstick`; неподдерживаемый профиль — `XR_ERROR_PATH_UNSUPPORTED` и продолжение, прочие ошибки — `Err`), `attach_action_sets` **до** `Session::begin`, `sync_actions` и чтение стика **только** в `FOCUSED`, иначе нулевые оси; радиальный deadzone 0.2 как у touch; ввод и физика актора — через узкий `prepare_snapshot` в **`unsafe`** `submit_openxr_stereo_gameplay_frame`: один predicted-time locate → host-колбэк **после** проверки views и **до** acquire возвращает owned `OpenXrStereoGameplayPrepareResult` (`GameSnapshot` + `eye_world_translation` + `suppress_local_character`, по умолчанию ноль/false); `GamePlayer::advance` остаётся в host; `yaw` для `MoveInput::from_axes` берётся из cyclops forward тех же `[CameraView; 2]` (tangent frame `ball_camera_basis`, при почти вертикальном взгляде — fallback на `default_camera.yaw`); без focus — нулевые оси; skip/timeout/ошибка кадра сбрасывает gameplay clock (не копит stale `dt`). **Opt-in lab self-locomotion:** `AIR_NATIVE_OPENXR_LAB_LOCOMOTION=1` активен только при `lab-room` + сборке `native-jolt` + `Some(GamePlayer)` — LOCAL якорь first-person (`world_from_local_first_person_lab`: капсула spawn + eye height из `player_shape`, heading lab), горизонтальный XZ сдвиг encode-`render_origin`, локальный mesh в encode **выключен** (сферы gameplay остаются); compositor poses без изменений; без room-scale/planet physics; HMD-приёмка не заявлена. Иначе legacy якорь `default_camera`/`basis_for_scene`. Остальные кнопки/прыжок/спринт вне объёма. Ожидание `Ready`/`Session::begin`, события состояния сессии (только свой `Session`), `Session::end` **только** на `STOPPING`, завершение QA-лимита через `request_exit` с опросом до `STOPPING` (таймаут 30 с) без сабмитов на `EXITING`/`LOSS_PENDING`, Pro-warmup с `attest_openxr_queue_exclusive`, затем stereo submit на runtime swapchain. Ошибки begin/end/рендера возвращаются в `Err`, не «только в лог». CPU-тесты `thumbstick_mapping_tests`, `locomotion_heading_tests`, `lab_anchor_tests`, `openxr_lab_eye_translation_tests` без live OpenXR. Ограничители QA: `AIR_NATIVE_OPENXR_VR_MAX_FRAMES`, `AIR_NATIVE_OPENXR_VR_ACQUIRE_MS`. **Opt-in путь к загрузчику (Windows):** переменная `AIR_NATIVE_OPENXR_LOADER_PATH` — только **абсолютный** путь к доверенному `openxr_loader.dll`; относительные отклоняются; при отсутствии файла — ошибка до `Entry::load_from` (`openxr` 0.22, feature `loaded`). Без переменной — прежний `Entry::load` (поиск по соглашениям платформы). Не меняет PATH, реестр, не копирует DLL и **не** переопределяет активный OpenXR runtime (его по-прежнему выбирает загрузчик). Пример SteamVR без правки PATH:

```powershell
$env:AIR_NATIVE_OPENXR_LOADER_PATH = 'C:\Program Files (x86)\Steam\steamapps\common\SteamVR\bin\win64\openxr_loader.dll'
.\gl-native.exe --vr --scene lab-room
```

Локальный smoke без этой переменной ранее доходил до `HMD_FORM_FACTOR_UNAVAILABLE`, когда `...\SteamVR\bin\win64` был в PATH процесса — явный путь даёт тот же DLL без PATH. Без `--vr` и без feature поведение прежнее. Browser-only `glass-liquid` не поддерживается.
- Тонкие mobile-хосты (Android/iOS): один [`air_native`](native/src/lib.rs) и общий `run_event_loop(event_loop, startup_scene)`; thin host только создаёт платформенный event loop и монтирует `air-runtime` ([`android_main`](native/src/lib.rs), [`air_ios_main`](native/src/lib.rs), [`platform/ios/main.m`](platform/ios/main.m)). Android и iOS передают `startup_scene = None` (только меню сцен). iOS: статическая линковка Jolt/joltc в Rust `staticlib` (`static=` в [`joltc-sys/build.rs`](native/vendor/joltc-sys/build.rs)); Android: `c++_shared`. **Windows MSVC static CRT (opt-in desktop packaging):** при `target-feature=+crt-static` у rustc (`RUSTFLAGS` / `rustflags`) build-скрипт [`joltc-sys/build.rs`](native/vendor/joltc-sys/build.rs) для `windows`+`msvc` включает `cmake::Config::static_crt(true)` и передаёт `-DCMAKE_MSVC_RUNTIME_LIBRARY=MultiThreaded` до `project()` vendored JoltC (CMake ≥3.16, CMP0091), чтобы Release `Jolt.lib` был `/MT` вместе с Rust; без `crt-static` — прежний динамический CRT Rust. PE-гейт `--require-static-crt` в [`tools/native-demo-package.mjs`](tools/native-demo-package.mjs) не доказывает link/runtime. Сборка Xcode/APK, codesign, install и FPS на устройстве здесь не подтверждены; см. [iOS thin host port](docs/ios-main-host-port.md).
- Стерео UI: `#stereo3d`, `#stereoSep` — side-by-side / immersive flag в пакете кадра, не SteamVR/WebXR-сессия.
- RHI status: `#rhiBackendStatus` (метка WebGPU в HTML).
- Нативное меню сцен (ревизия `a465f4e25`): [`ground_scene_menu.rs`](native/src/ui/ground_scene_menu.rs) повторяет порядок и тексты карточек веб-`#sceneMenu` (`earth`, `rocket`, `orbit`, `lake`, `lab-room`, `forest`; `glass-liquid` в списке, но не запускается). Тема GROUND (шрифты Oswald/Inter и фон) читается из выбранного корня ресурсов через [`platform/assets`](native/src/platform/assets.rs): явный `AIR_RESOURCE_ROOT` с каталогом `assets/`, иначе `assets/` рядом с исполняемым файлом; отладка может падать на дерево исходников, релиз — нет. Перед первым egui-проходом `UiLayer` вызывает `prepare_theme` (конструктор и prepass): egui применяет `set_fonts` только со следующего прохода, поэтому отложенная установка внутри отрисовки ломала первый кадр. Прокрутка карточек — вертикальный `ScrollArea`, как `#sceneMenu { overflow-y: auto }`. Локальная проверка: 18 Node зелёных, успешная release-сборка `native-jolt`, Windows Vulkan (RTX 3060 Ti) — первый кадр с веб-фоном/шрифтами, прокрутка, вход в Orbit и возврат в меню по `M`. Это не публикация веба и не приёмка установленного пакета; нативный Glass Liquid, полный паритет настроек и «холодный» старт не заявлены.

Лимиты: цель platform parity перечисляет независимые VR-маршруты (SteamVR, standalone headset, streaming); успешный SBS, Naga или наличие SDK не делают VR ready. Mobile/store acceptance не закрыты. Не утверждать feature parity native ↔ browser.

WebGPU — браузерный интерфейс GPU; native использует wgpu поверх доступного бэкенда. Общее описание сцены и шейдерные контракты уменьшают дублирование, но хост всё равно отвечает за окно, поверхность, ввод, жизненный цикл и особенности устройства. Код native: [renderer](native/src/gfx/renderer.rs). В полноценном XR нужны позы и проекции глаз от runtime, корректная подача кадров и контроллеры; простое деление экрана на два изображения этого не обеспечивает.

**Нативный OpenXR (заготовка, не готовый VR):** общий CPU-контракт стерео-вида — [`presentation`](native/src/presentation.rs) (`RigidPose`, асимметричный `EyeProjection`, `CameraView` с f64 rebase). **Пакет VP персонажа/ригид** (`native/src/character/frame.rs` → `pack_actor_view_projection`): mono path без `CameraView`; опционально `prepare_with_camera_view` / `prepare_static_with_camera_view` пишут в первые 16 слов кадра rolled/asymmetric projection **без повторного вычитания eye** (модельные матрицы уже eye-relative). **Pro primary-ray (opt-in):** хвост `FrameUniforms.eyeProjectionTangents` в [`ray-header.js`](shaders/webgpu/ray-header.js) (left, right, down, up; нули = прежний symmetric `uFov()`); `proPrimaryRayDirection` в [`ray-pro-gbuffer.js`](shaders/webgpu/ray-pro-gbuffer.js) для `proCameraRay` / `proSampleRay`; браузер — [`packEyeProjectionTangents`](rhi/webgpu-uniforms.js), натив — [`pack_eye_projection_tangents` / `apply_eye_projection_tangents`](native/src/gfx/uniforms.rs); арена сцены 512 B (`32 * 16`). **Gameplay encode (native):** [`renderer.rs`](native/src/gfx/renderer.rs) — `prepare_gameplay_frame` / `encode_gameplay_into_encoder`; общий bootstrap `initialize_shared_gpu_resources` для desktop `new` и OpenXR; дескриптор устройства для сессии — `GpuRenderer::vulkan_openxr_device_descriptor` (тот же контракт, что в `create_session_with_guard`); конструктор **`new_from_vulkan_openxr_session`** (`openxr-vulkan`, Windows) берёт `device`/`queue` из [`VulkanOpenXrSession`](native/src/platform/openxr_vulkan.rs) (без второго адаптера), windowless контракт `GameplayExternalTargetContract` (`Rgba8UnormSrgb` / `Bgra8UnormSrgb`, extent ≤ `device.limits.max_texture_dimension_2d`, от swapchain bridge); зеркало на монитор не подключается (sRGB HMD-пайплайн vs другой формат/extent surface); `encode_gameplay_into_color_target` сверяет формат с `presentation_color_format`; окно — `render` только при `surface` (`GameplayTemporalPolicy::Window`); внешний глаз — `encode_gameplay_into_color_target` (`IsolatedEye`, `SubmissionIndex`); `ProTracePass::capture_view_with_eye_projection` пишет tangents в immutable trace snapshot до bind group (mono — `capture_view` с нулевым sentinel); presentation path держит `ViewState.cam_pos = 0` при eye-rebase геометрии, `render_origin` — мировая поза глаза, `cam_roll = 0` (крен только в basis `CameraView` и tangents); акторы через `prepare_with_camera_view` / `prepare_static_with_camera_view`. Primary G-buffer контракт без смены форматов. Стерео-транзакция геймплея: **`unsafe`** `GpuRenderer::submit_openxr_stereo_gameplay_frame` (`OpenXrStereoGameplayHost`, опциональный `prepare_snapshot` / `OpenXrStereoGameplayPrepare` → `OpenXrStereoGameplayPrepareResult`) — один predicted locate, host-колбэк до acquire (finite `eye_world_translation` и `suppress_local_character` на encode), acquire/wait, **`unsafe`** Vulkan init clear, импорт, два глаза в одном queue submit, `WaitForSubmissionIndex`, `release_stereo`, owned `stereo_projection_views` + borrowing `stereo_projection_layer` at `finish` (`xrEndFrame`); на время транзакции и init хост **не** должен параллельно гонять warmup/upload/`device.poll` на той же session queue; при неоднозначном fence после init — `BridgePoisoned` и `unknown_init_holders` (`ManuallyDrop`: без неявного drop `Device`/swapchain; сброс моста забывает паркованные holders — карантин на время процесса, не штатный recovery); до submit ошибки — `quiescent` и обычный RAII destroy. Подробно — [`docs/xr-main-port-contract.md`](docs/xr-main-port-contract.md). `--vr` поднимает сессию и шлёт projection layers, но устойчивый `VISIBLE`/видимость на шлеме, compositor layout после blit и field приёмка не закрыты. Опциональный адаптер кадра OpenXR только для Windows: Cargo-feature `openxr-frame` → [`platform/openxr_frame.rs`](native/src/platform/openxr_frame.rs). Feature `openxr-vulkan` (зависит от `openxr-frame`) добавляет [`platform/openxr_vulkan.rs`](native/src/platform/openxr_vulkan.rs) (Vulkan enable2, импорт `VkInstance`/`VkDevice` в wgpu 24) и [`platform/openxr_swapchain.rs`](native/src/platform/openxr_swapchain.rs): **два** runtime swapchain на глаз, sRGB Vulkan↔wgpu, **сырые** `acquire`/`wait` через `instance().fp()` (обёртка OpenXR 0.22 на `TIMEOUT_EXPIRED` не используется); после обоих wait — эксклюзивный `StereoReadyPairLease` с сырыми `VkImage`/размерами (без `TextureView` до импорта), при обрыве на правом глазе — `StereoPartialReadyLease` только с `abort`; `TIMEOUT_EXPIRED` оставляет `Acquired` для повторного wait; **`unsafe`** импорт и **`unsafe`** `release_stereo` только на **том же** мосту: `StereoImportedPair` хранит приватный `Arc`-токен моста (одних индексов лево/право недостаточно); хост доказывает завершение GPU-очереди до release (конкретный fence здесь не кодируется); частичный dual-release, неудачный abort/cleanup импорта или poison mutex swapchain → терминальный `BridgePoisoned` без повторного acquire; HAL drop callback удерживает swapchain. Не вызывает `Session::begin`, не шлёт composition layers, не в игровом цикле. Сборка с feature ≠ поддержка шлема; раскладки Vulkan-изображений и видимый HMD не подтверждены. Контракт: [`docs/xr-main-port-contract.md`](docs/xr-main-port-contract.md).

## Производительность и диагностика {#performance-diagnostics}

Подготовка отдельных шейдеров рельефа показывает состояния `queued`, `preparing`, `ready`, `error`, `cancelled` и сохраняет время очереди и подготовки. Это время включает работу хоста и создание pipeline, а не GPU-время кадра. Компактная метка продолжает показывать текущий этап после готовности ядра и отличает подготовленный банк от активного. Под той же строкой (свернуто по умолчанию) можно раскрыть список неизменяемых записей: сначала `preparation[]` целевого relief-банка (`getReliefSourceStatus`), плюс leaf-строки активного банка из `getActivePipelinePreparationStatus()` — во время компиляции canonical core или optional reflection (`compiling`/`error` по `base`/`glossy`/`indirect`) и terminal-строки с сохранёнными ms, пока RHI держит их в `activeBank.preparationSnapshot` (пустой или новый снимок сразу убирает pipeline-строки из HUD, без локального кэша). Без синтетических этапов вне этих снимков. Кнопка на панели, Enter/Space, прокрутка до 160px. Статус опрашивается не чаще одного раза в 200 мс. Раскрываемый checklist на обычных сценах без progressive core включается, если RHI экспортирует эти telemetry-методы (`shaderChecklistOnly`: только рельеф/отражение и список, без preview/canonical-core строк); пустая панель не показывается. Без обоих hooks хост выставляет seam `ordinary-rhi:shader-checklist-telemetry-unavailable`. Реализация: `rhi/webgpu-pro-pipelines.js`, `env/browser/progressive-core-status.mjs`, `env/browser/app.js`. Это диагностика, не ускорение FPS.

Назначение: ограничить частоту симуляции/кадра и снять локальный CPU-снимок настроек.

- `#targetFps` (`0` Unlimited, 30…144).
- HUD: `#fpsHud`, `#cameraHud`, `#clockHud`.
- Диагностика: `#downloadSceneDiagnostics`, `#sceneDiagnosticsStatus`, `#sceneDiagnosticsPrivacy` — локальный JSON по клику, без URL/query; CPU staging, не GPU readback ([`env/browser/scene-diagnostics.js`](env/browser/scene-diagnostics.js)). Поле `activePipelinePreparation` — одноразовый снимок подготовки leaf pipeline активного банка (`queued`/`preparing`/terminal, owner, elapsed по `performance.now`); отдельно от `getReliefSourceStatus().preparation` целевого рельефного банка. При общем pipeline cache стадии shader/pipeline не разделяются (`combined-cache`); без RHI значение явно `null`. Без URL, WGSL и сырых логов; не меняет расписание компиляции и не читает GPU ([`rhi/webgpu-pro-pipelines.js`](rhi/webgpu-pro-pipelines.js)).
- Compare split: `#compareMode` и left/right overrides; полнокадровый post остаётся глобальным.
- Opt-in GPU pass timing в RHI через query `gpuPassPerf` (код [`rhi/webgpu.js`](rhi/webgpu.js)) — инструмент разработки, не публичный бенчмарк сайта.

Лимиты: HUD FPS и download diagnostics не заменяют принятые runtime/image gates. Не копировать сырые логи, профили устройств или переписку в публичные статьи. Изолированные aerial/cost прогоны — evidence в internal docs, не «принятая производительность релиза».
