# Air Engine: устройство и настройки

<!-- Native Windows demo packaging only; not a browser setting or web runtime asset. -->
Опционально `node tools/native-demo-package.mjs … --dxc-pair-dir <абсолютный-каталог>` копирует явно переданную офлайн-пару `dxcompiler.dll` + `dxil.dll` рядом с `GROUND.exe` (оба имени из фиксированного allowlist, обычные файлы, PE32+ x64 DLL, SHA-256 в `package-manifest.json`). Без флага поведение прежнее. Инструмент не ищет Windows SDK, не скачивает библиотеки и не снимает ограничения redistribution; `publicationReady` остаётся `false`. Нативный DX12 runtime по-прежнему ищет пару сначала в каталоге исполняемого файла (`native/src/gfx/dxc_discovery.rs`). При отсутствии `AIR_DXC_DIRECTORY`, `WGPU_DX12_COMPILER` и `AIR_RESOURCE_ROOT` зафиксированная офлайн-упаковка (`ecc9499b7`, JPEG+DXC) на RTX 3060 Ti загрузила обе DLL из каталога рядом с `GROUND.exe` (проверка загруженных модулей ОС) и дошла до обычного Earth `world-dry` с preview/canonical ~3.66/14.14 с по отметкам показа кадра; это не доказательство FPS, визуального паритета, чистой машины без SDK или права распространять DLL. Отдельный синтетический offscreen fine-Earth DX12 harness (кэш не контролировался) прошёл численную проверку за ~190 с (FXC) vs ~27 с (DXC из Windows SDK); поэтапный bytecode там ~58/3 с (directPrepare) и ~61/5 с (atmosphere) — не сопоставляйте это с ~14 с обычной демо-упаковки и не трактуйте как гарантию ~7× для всех сцен. См. `docs/windows-demo-package-2026-11-06.md`.

Обычная упаковка Windows-демо по умолчанию копирует проверенные lossless PNG и урезанный `manifest.json` (`png-only`) из нативного pinned-каталога `native/release-assets/orbit-world-texture-derivatives/` в пакетный подкаталог `assets/orbit-world-texture-derivatives/`. Этот pinned-каталог не входит в web runtime. Флаг `--orbit-jpeg-only` оставляет только авторские JPEG; `--orbit-derivatives-dir` по-прежнему подставляет проверенный абсолютный QA-export. При отсутствии или ошибке PNG нативный runtime откатывается к JPEG. Браузер и обычные игровые настройки не меняются. На нативном `ray-warmup`, когда запрошены world-текстуры, те же проверенные 4096 day/night производные (без новых blob) допускаются для `world-dry` (Planet/Rocket) и обоих dry-relief профилей, если каталог найден (`AIR_NATIVE_ORBIT_TEXTURE_DERIVATIVE` или упакованный `assets/orbit-world-texture-derivatives/`); сцены lab/water/forest и warmup без карт Земли остаются на JPEG. Отказ по manifest/hash/cap по-прежнему откатывается к авторским JPEG. Сборка/Naga ≠ GPU; существующий DX12 QA-лог для `world-dry` фиксировал ~2.94 с + ~1.18 с на JPEG decode/resize пары — повторное same-binary A/B с PNG или `--orbit-jpeg-only` не заявляется этой правкой. Внутренний отчёт: [orbit Windows demo PNG package](docs/orbit-windows-demo-png-package-2026-11-29.md).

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

**Стекло по требованию (кандидат Rocket в QA):** [`shouldUseLazyPrimaryTransmission`](env/browser/app.js) переиспользует политику Earth для обычного старта Rocket без воды, стерео и сравнения. `lazyPrimaryTransmission=0` возвращает раннюю подготовку. Когда наблюдатель впервые видит стекло, он запрашивает штатные шейдеры (`primary-view-demand`); до их готовности оболочка может выглядеть **временно непрозрачной**. На локальной RTX 3060 Ti площадка не запрашивала стекло, а при переносе камеры внутрь тора оно включилось без перезапуска. Это не сравнение времени полной загрузки или FPS и не подтверждение публикации кандидата.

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

В сборке Native QA флаг `AIR_QA_FINITE_ATMOSPHERE_ALL_ELEVATIONS=1` расширяет [ограничение запросов видимости](shaders/webgpu/ray-atmosphere-query-budget.js) на все положения Солнца для сухого профиля с детальным ETOPO при множителе экспозиции от 0 до 1. При большей экспозиции применяется штатное ограничение по положению Солнца. Бюджет погрешности и дальность проб прежние. Это эксперимент сборки, не настройка игрока.

Опубликованный адаптивный путь атмосферы допускается только для подходящих видов Earth: clear/dry, внутри оболочки, с достаточной оценкой покрытия планетой. Его нельзя считать общим ускорением любой сцены. Код: [поле переноса](shaders/webgpu/ray-aerial-field.js), [владелец GPU-ресурса](rhi/webgpu-aerial-field.js). Новые варианты RGB-упаковки, порога покрытия и поддержки касательной плоскости проверяются отдельно и не включены этой документацией в релиз. Согласие глубины и нормалей само по себе не доказывает одинаковую видимость Солнца.

## Рельеф и снимки местности {#terrain-imagery}

В нативной QA-ветке с Jolt можно открыть географическую точку командой
`gl-native --earth-site=27.98,86.925` (широта, долгота в десятичных градусах).
Детализация берётся из установленного `assets/world/terrain/global/tiles-60s`:
для локального окна читаются и проверяются четыре тайла. Без манифеста
используется обзорный рельеф, повреждённый пакет не подменяется молча.
`AIR_NATIVE_ETOPO_DATA_ROOT` позволяет держать этот пакет отдельно от игры:
указывается абсолютный каталог, внутри которого лежит
`assets/world/terrain/global/tiles-60s`. Ошибка явно указанного каталога
останавливает запуск точки. Для снимков отдельно используется `AIR_NATIVE_BMNG_DATA_ROOT`.
На этапе «Загрузка рельефа» чтение и подготовка коллизий идут в фоне.
Можно вернуться в меню: результат отменённого запуска не откроет сцену.
Обычная сцена Земли с домом не меняется. Это параметр настольного запуска,
не функция опубликованной веб-версии или мобильного интерфейса.
В нативном потоке снимков при ожидании замены предыдущая текстура остаётся
в своих географических границах; за ними используется общая карта планеты.
Текстура и границы переключаются вместе. При быстром движении
камеры приоритет получает последнее окно, в том числе возврат к уже
декодируемому окну. Рельеф и снимки загружаются независимо.
Меню и экран загрузки не заказывают снимки для временной камеры.
Нативный поток BMNG выбирает `z1–z7` по высоте камеры над опорной сферой,
используя пороги браузерного потока. Для выбранного уровня декодируется
одно окно из четырёх тайлов. Плавное смешивание уровней в native пока не предусмотрено.
Полоса удержания ±5% вокруг порога не даёт небольшим колебаниям высоты
постоянно перезапускать загрузку соседнего уровня.
Для обзорных уровней нативная камера выбирает окно по пересечению луча
из центра кадра с опорной сферой Земли. Если луч проходит мимо или выбран
приповерхностный `z7`, сохраняется выбор по точке под камерой.
Сухие нативные профили с обзорным и детальным рельефом могут загрузить
подготовленные обзорные PNG дня и ночи вместо уменьшения исходных JPEG
при запуске. При отсутствии совместимого пакета остаётся путь через JPEG.
В детальном нативном профиле QA проход атмосферы использует локальные
границы уклона, чтобы реже проверять пересечение рельефа. На границах
окон остаётся прежний консервативный шаг. Это не меняет высоты или коллизии
и не включено на опубликованном веб-стенде.
Сухие профили географической точки, обычной Земли и ракетной площадки
не запускают пайплайн орбитального стекла. На орбите стекло остаётся активным.
Выход в нативное меню отменяет оставшиеся стадии подготовки шейдеров.
Уже выполняющийся вызов драйвера закончится; отмена не считается ошибкой.
В списке ожидавшие отменённые стадии помечаются `[-]`.

В экспериментальной Windows-сборке с Jolt параметр
`AIR_QA_ETOPO_SITE=широта,долгота` при запуске `--scene earth` включает
проверку рельефа ETOPO. После 192 м перемещения персонажа следующий участок
готовится в фоне. Физика и графика используют один пакет высот: если Jolt
отклоняет новый участок, остаётся прежний. Полёт свободной камеры не меняет
участок коллизий. Это режим QA, а не настройка опубликованной игры.

Для того же QA-запуска `AIR_QA_FINE_WINDOW` указывает на каталог с подготовленным
60-секундным окном ETOPO. И локальные коллизии, и дальний рендер берут высоты
из этого окна; за его пределами используется обзорный ETOPO. Это фиксированное окно.
Вместо него можно указать `AIR_QA_ETOPO60_ROOT` на локальный каталог `tiles-60s`.
В этом режиме при переходе персонажа между окнами один фоновый поток проверяет
и читает четыре тайла. Рендер и Jolt принимают новое окно вместе; до этого
остаётся прежнее. За пределами широт ±84,5° загрузчик выбирает обзорный слой.
Для трассировки в этом режиме граница уклона в зоне смешивания считается
по соседним ячейкам обзорного слоя с запасом на интерполяцию и округление.
Перепад между слоями ограничивается отдельно на каждом участке края окна
размером 0,5°, где действительно меняется вес смешивания.
В экспериментальной сборке `AIR_QA_ATMOSPHERE_LOCAL_SLOPE=1` солнечные
лучи атмосферного прохода используют локальный предел уклона, пока луч
гарантированно остаётся во внутреннем блоке. На краю окна и за пределами
блока сохраняется обычный обход. Это флаг сборки QA, не настройка игрока.
Это не штатная загрузка рельефа при полёте камеры и не сетевой стриминг.

Назначение: планетарный рельеф Earth и опциональный диагностический tile-слой.

- Повтор загрузки: `#terrainRetryBtn`; HUD `#terrainDebugHud`.
- Провайдер тайлов (не глобальный LOD-рельеф сцены): `#enableGoogleTerrainProvider`, `#googleMapsApiKey` (disabled placeholder), `#googleMapZoom`, `#terrainProviderStatus`, `#terrainProviderPreview`.

Поток: DEM/overview грузится отдельно от toggle провайдера; [планетарный поток рельефа](engine/terrain/planet-relief-stream.mjs) и [браузерный владелец](env/browser/terrain-stream.js) управляют готовностью данных. Диагностический провайдер normal/terrarium не равен основному покрытию поверхности и не превращает его в Google Maps.

Рельеф задаёт высоты, а снимки — цвет поверхности: это разные наборы данных и разные уровни детализации. В локальных областях используются более подробные данные; вне их нужна родительская планетарная поверхность, а не висящая плоскость. Большие мировые координаты не следует бездумно передавать в float32: физика и рендер используют локальные представления и привязки. Детализация должна зависеть от видимой ошибки и доступного бюджета, но наличие стриминга не означает завершённую оптимизацию каждого масштаба.

Снимки высокой детализации в shared WGSL (`shaders/webgpu/ray-header.js`, binding 5): `texture_2d_array<f32>` с одним слоём (`TERRAIN_IMAGERY_LAYER = 0`). Браузер и native создают один array layer, пишут и строят mip только для слоя 0; второй слой BMNG/crossfade не активирован — foundation ABI без многослойного runtime.

**Native indexed NASA BMNG (Earth/Orbit, QA):** CPU-адмиссия — `native/src/world/indexed_bmng_imagery.rs`; residency и офф-рендер decode — `indexed_bmng_imagery_residency*.rs`. В decode-воркере и при загрузке packaged overview строится полная цепочка premultiplied-linear mips (`build_terrain_imagery_gpu_mips`, 11 уровней для 1024²); gfx загружает готовую цепочку и `terrain_tile`, без GPU `MipmapPass` на кадре. Один слой array layer 0; crossfade/второй слой отсутствуют. **Два read-only корня:** абсолютный `AIR_NATIVE_BMNG_DATA_ROOT` — только пирамида `tiles-lod`; упакованный overview — spawn quartet в repo (`native_packaged_imagery_root`), без жёсткой привязки к диску QA. Без переменной оба сходятся к упакованному корню. Упаковщик включает манифест и четыре обзорных снимка, а полную пирамиду можно подключить отдельно без копирования. Смена окна по надиру камеры (body-fixed). Один decode, non-blocking drain. CPU `native_publication_path_updates_terrain_tile_and_layer0_cpu` связывает внешний BMNG и packaged overview; GPU HDR `native_publication_changes_hdr_primary_center` требует env + `AIR_GPU_BACKEND`, device через `ProTransportPass::required_features()` / `aggregate_limits()`, сравнение before/inside/outside — не паритет с браузерным atomic crossfade.

**Native opt-in WorldCover annual-v3 (QA, не релиз):** корень cook-пакета рецепта `worldcover2021-2020-erp-rgbnir-overview-linear-srgb-alpha-png-v3` (`native/src/world/worldcover_imagery.rs`, `tools/prepare-worldcover-detail.mjs`). Абсолютный `AIR_NATIVE_WORLDCOVER_DATA_ROOT` предпочтителен; относительный env отключает WorldCover без перехода на packaged. Если переменная не задана, один раз при старте host ищет `assets/world/imagery/esa-worldcover-2021/annual-v3/preparation.json` под platform resource mount (`select_worldcover_data_root` в `worldcover_imagery_residency.rs`). Без admitted marker residency отсутствует: BMNG/overview остаётся на слое 0. Нужны также `AIR_NATIVE_BMNG_DATA_ROOT` (пирамида снимков) и ETOPO через `AIR_QA_ETOPO60_ROOT` или `AIR_NATIVE_ETOPO_DATA_ROOT` для witness с локальным рельефом. Географическая точка QA: `gl-native --earth-site=широта,долгота` (тот же контракт, что в заголовке раздела). Поток: `indexed_bmng_imagery_residency_host.rs` опрашивает камеру, `worldcover_imagery_residency.rs` планирует zoom z8–z14 по радиальной высоте над опорной сферой (не над локальным рельефом), один фоновый decode-поток; при смене спроса во время decode интерес откладывается. Если fine-тайла нет, берётся deepest installed parent (типичный witness Alps: запрос z13/z14, установлен `imagery/12/4312/989`). Соседние fine-окна переиспользуют одну parent-публикацию без второго decode. Публикация заменяет только layer 0: `Rgba8Unorm`, `mip_level_count: 11` (worker-built premul mips, sRGB decode на mip0 как в браузере), без новых WGSL. Лицензия и атрибуция указаны в манифесте набора (CC-BY-4.0, ESA WorldCover); нативный загрузчик отдельно проверяет идентичность тайла и хэши PNG и декодированных пикселей; это не загрузка глобального 10 m покрытия: широты вне −60…+83° и сетка z8–14 с бюджетом ≤8 тайлов на атлас. CPU-контракт: 24 CPU-теста, включая выбор корня packaged/explicit и реальные файлы в `worldcover_imagery.rs` / `worldcover_imagery_residency::tests`. GPU witness `native_publication_worldcover_etopo_z12_primary_witness` (`earth_spawn_imagery_gpu_tests.rs`, `--features native-jolt`, `--ignored`): на RTX 3060 Ti при QA `ebdce0361` Vulkan/DX12 дали hit0 L1 = 0, albedo L1 ≈ 0.730/0.798, HDR L1 ≈ 1.245/1.363, отключение local terrain mesh — Δdepth ≈ 0.133/0.361 m. Это readback primary center, не FPS и не production cold-start. Создание Pro graph на том же профиле (warm/driver cache не контролировался): ≈ 24.2 s Vulkan / ≈ 184.4 s DX12; на DX12 отдельно directPrepare ≈ 65.2 s и atmosphere ≈ 65.7 s; фазы admission/publication порядка сотен миллисекунд. Отклонённые исследования: deferred-only Vulkan ≈ 33 s на создание графа; DX12 deferred остановлен > 259 s без graph; budget opt-in DX12 ≈ 188 s — не исправление старта. Сравнение live progressive DX12 (opt-in preview / canonical / off) — порядка 8.4 s / 34.5 s / 19.5 s до первого полного кадра без preview, кэш последовательный, политика progressive не менялась. Запуск witness (подставьте свои абсолютные корни):

```text
set AIR_GPU_BACKEND=vulkan
set AIR_NATIVE_BMNG_DATA_ROOT=<absolute indexed BMNG pack>
set AIR_QA_ETOPO60_ROOT=<absolute tiles-60s>
set AIR_NATIVE_WORLDCOVER_DATA_ROOT=<absolute annual-v3 cook root>
cargo test -p gl-native native_publication_worldcover_etopo_z12_primary_witness --manifest-path native/Cargo.toml --features native-jolt -- --ignored --nocapture
```

Лимиты: filehost/ETOPO fallback и тонкий streaming — отдельные runtime gates; полный глобальный LOD/imagery parity не утверждается. WorldCover native не включён в обычную Windows demo и не заявляет браузерный regional streaming. Не публиковать адреса LAN/учётки ключей.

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
- **Progressive launch:** нативный dry leaf `preview` (`previewMain`, layout `effects`) в `previewPass` для `world-dry` (и при явном `AIR_NATIVE_PROGRESSIVE_LAUNCH=1` также `world-dry-fine-relief`). `GpuRenderer` один раз на запрос сцены вычисляет `ProgressiveLaunchPolicy` по разрешённому wgpu-бэкенду, профилю/актёрам (`world-dry` Earth/Rocket: None/Astronaut/Rocket) и env: `0` всегда выключает, `1` — прежние opt-in лимиты, без переменной на **Windows DX12** для обычного dry mono Earth/Rocket progressive core включается по умолчанию (остальные OS/бэкенды/Orbit/relief/wet/XR — без изменений). Та же policy передаётся в checklist, единственный worker `ray-warmup` и display (Windows mono, не XR). Worker компилирует trace/preview/output один раз, затем direct/atmosphere с общим `Arc`; после раннего `RayWarmupPreviewReady` хост рисует trace→preview→output в `ProPreviewTargets` и блитит scene HDR под загрузкой/checklist, без post/history. Смена сцены/отмена сбрасывает preview; terminal warmup → canonical graph. Ошибка preview → канонический порядок. Сборка/Naga ≠ GPU/кадр.
- **Native first-scene present timing (QA, opt-in):** `AIR_NATIVE_LAUNCH_TIMING=1` — одноразовые строки лога (`target=air_native_launch_timing`, префикс `AIR_NATIVE_LAUNCH_TIMING`) после первого успешного encode + `queue.submit` + `present` на запрос сцены: отдельно `preview-present` (progressive preview blit) и `canonical-present` (post + blit ядра). Поля: `kind`, `enabled`, `backend`, `profile`, `elapsed_ms` от якоря в `prepare_scene_load` (то же, что кнопка меню / `--scene`), не от «шейдеры готовы» и не от скрытия лоадера. Без флага — один `canonical-present-baseline` на первый канонический present (контроль A/B). Сброс при отмене/новой сцене; без per-frame логов и GPU readback. Код: [`native/src/lib.rs`](native/src/lib.rs), [`native/src/gfx/renderer.rs`](native/src/gfx/renderer.rs). Не заменяет визуальную приёмку и live A/B координатором.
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
- Loopback Rocket: `framePerf=1&regionalAtmosphereDirectionalQA=1` (только localhost/127.0.0.1/::1, сухая сцена без облаков/воды/cooperative) подставляет shared `regionalDirectionalRateQA` только в leaf WGSL прохода **Atmosphere** при активном банке `regional-v1`; Trace/Direct/Output и транспортные графы без изменений. Нативный аналог — `AIR_QA_FINE_DIRECTIONAL_RATE=1`. Только QA, не релизное качество или FPS ([`env/browser/app.js`](env/browser/app.js), [`rhi/webgpu-pro-pipelines.js`](rhi/webgpu-pro-pipelines.js)).
- Loopback Rocket: `framePerf=1&rocketReliefCompileFairnessQA=1` (те же localhost/сухие ограничения, что у directional QA) после готовности canonical core даёт одному ещё leased `point-pair-v3-v4` leaf один сериализованный слот компилятора между optional reflection leaf jobs; не обходит first-transmission gate, не меняет commit/readiness банков и выключен по умолчанию. Только наблюдение scheduling, не FPS ([`env/browser/app.js`](env/browser/app.js), [`rhi/webgpu-pro-pipelines.js`](rhi/webgpu-pro-pipelines.js), [`tests/overview-relief-banks.test.mjs`](tests/overview-relief-banks.test.mjs)).

Лимиты: HUD FPS и download diagnostics не заменяют принятые runtime/image gates. Не копировать сырые логи, профили устройств или переписку в публичные статьи. Изолированные aerial/cost прогоны — evidence в internal docs, не «принятая производительность релиза».
