(function () {
  const entries = [
    ['Dense forest grass', 'Густая трава в лесу', 'Dense forest grass'],
    ['Near-camera instanced grass in the forest. Disable to compare performance.', 'Трава рядом с камерой на сцене леса. Выключите для сравнения производительности.', 'Near-camera instanced grass in the forest. Disable to compare performance.'],
    ['Indirect lighting', 'Непрямое освещение', 'Indirect lighting'],
    ['Standard (default)', 'Стандартное (по умолчанию)', 'Standard (default)'],
    ['Spatial GI (experimental)', 'Пространственное GI (экспериментально)', 'Spatial GI (experimental)'],
    ['Experimental spatial GI applies only in Path tracing to eligible clear, dry Earth views. Other views use the standard method. The current scene continues during preparation.', 'Экспериментальное пространственное GI доступно только при трассировке путей для подходящих ясных, сухих видов Земли. В остальных случаях используется стандартный метод. Во время подготовки текущая сцена продолжает работать.', 'Experimental spatial GI applies only in Path tracing to eligible clear, dry Earth views. Other views use the standard method. The current scene continues during preparation.'],
    ['Indirect lighting: standard.', 'Непрямое освещение: стандартное.', 'Indirect lighting: standard.'],
    ['Indirect lighting: preparing shaders.', 'Непрямое освещение: подготовка шейдеров.', 'Indirect lighting: preparing shaders.'],
    ['Indirect lighting: experimental active.', 'Непрямое освещение: экспериментальный метод активен.', 'Indirect lighting: experimental active.'],
    ['Indirect lighting: experimental active; error.', 'Непрямое освещение: экспериментальный метод активен, обнаружена ошибка.', 'Indirect lighting: experimental active; error.'],
    ['Indirect lighting: waiting for path tracing.', 'Непрямое освещение: ожидание трассировки путей.', 'Indirect lighting: waiting for path tracing.'],
    ['Indirect lighting: unsupported view; using standard.', 'Непрямое освещение: неподдерживаемый вид; используется стандартное.', 'Indirect lighting: unsupported view; using standard.'],
    ['Indirect lighting: preparation failed; using standard.', 'Непрямое освещение: ошибка подготовки; используется стандартное.', 'Indirect lighting: preparation failed; using standard.'],
    ['Indirect lighting: prepared; waiting for a real frame.', 'Непрямое освещение: подготовлено; ожидание реального кадра.', 'Indirect lighting: prepared; waiting for a real frame.'],
    ['Atmosphere optimization: waiting for a suitable view.', 'Оптимизация атмосферы: ожидание подходящего ракурса.', 'Atmosphere optimization: waiting for a suitable view.'],
    ['Atmosphere optimization: available in the Earth scene.', 'Оптимизация атмосферы доступна на сцене Земли.', 'Atmosphere optimization: available in the Earth scene.'],
    ['Atmosphere optimization failed. Turn it off and on to retry.', 'Ошибка оптимизации атмосферы. Выключите и включите её для повтора.', 'Atmosphere optimization failed. Turn it off and on to retry.'],
    ['Atmosphere optimization: off.', 'Оптимизация атмосферы выключена.', 'Atmosphere optimization: off.'],
    ['Atmosphere optimization: preparing shaders; standard rendering continues.', 'Оптимизация атмосферы: готовятся шейдеры; стандартный расчёт продолжается.', 'Atmosphere optimization: preparing shaders; standard rendering continues.'],
    ['Atmosphere optimization: active for this view.', 'Оптимизация атмосферы работает для текущего ракурса.', 'Atmosphere optimization: active for this view.'],
    ['Atmosphere optimization: ready; standard rendering for this view.', 'Оптимизация атмосферы готова; для текущего ракурса используется стандартный расчёт.', 'Atmosphere optimization: ready; standard rendering for this view.'],
    ['Adaptive atmosphere', 'Адаптивная атмосфера', 'Adaptive atmosphere'],
    ['Prepare atmospheric reuse only for useful clear ground views; other views keep standard atmosphere.', 'Оптимизация атмосферы для ясных видов поверхности. В остальных ракурсах используется стандартный расчёт.', 'Prepare atmospheric reuse only for useful clear ground views; other views keep standard atmosphere.'],
    ['Retry geographic data', 'Повторить загрузку геоданных', 'Retry geographic data'],
    ['Clouds: off.', 'Облака выключены.', 'Clouds: off.'],
    ['Clouds: off; finishing the current shader.', 'Облака выключены; завершается текущий шейдер.', 'Clouds: off; finishing the current shader.'],
    ['Clouds requested: preparing shaders. The scene continues without clouds.', 'Облака запрошены: готовятся шейдеры. Сцена пока работает без облаков.', 'Clouds requested: preparing shaders. The scene continues without clouds.'],
    ['Clouds: active.', 'Облака работают.', 'Clouds: active.'],
    ['Cloud shaders failed. Turn clouds off and on to retry.', 'Ошибка шейдеров облаков. Выключите и включите облака для повтора.', 'Cloud shaders failed. Turn clouds off and on to retry.'],
    ['Settings', 'Настройки', 'Settings'], ['Close', 'Закрыть', 'Close'],
    ['RHI, camera, lighting and render quality', 'Графика, камера, освещение и мир', 'Graphics, camera, lighting and world'],
    ['System', 'Система', 'System'], ['World', 'Мир и физика', 'World and physics'],
    ['Camera', 'Камера', 'Camera'], ['Sun / Atmosphere', 'Свет и атмосфера', 'Light and atmosphere'],
    ['Render', 'Рендеринг', 'Rendering'], ['FX / Motion', 'Эффекты', 'Effects'], ['Compare', 'Сравнение', 'Comparison'],
    ['Backend', 'Графический движок', 'Graphics backend'],
    ['RHI: WebGPU · Pro Render multi-pass pipeline', 'WebGPU: многопроходный рендеринг Pro Render.', 'WebGPU: Pro Render multi-pass rendering.'],
    ['Target FPS', 'Ограничение частоты кадров', 'Frame rate limit'], ['Unlimited', 'Без ограничения', 'Unlimited'],
    ['Target FPS: лимит частоты кадров симуляции и отрисовки. Unlimited = максимум браузера.', 'Ограничивает частоту симуляции и отрисовки. Без ограничения: максимум, доступный браузеру.', 'Limits simulation and rendering frequency. Unlimited uses the maximum available browser rate.'],
    ['WebGPU Post', 'Постобработка', 'Post-processing'], ['Off', 'Выключено', 'Off'],
    ['Compute sharpen', 'Повышение резкости', 'Sharpening'], ['Sharpness', 'Сила повышения резкости', 'Sharpening strength'],
    ['WebGPU Post: постобработка после основного рендера через compute shader.', 'Обработка готового изображения на GPU после рендеринга сцены.', 'Processes the rendered image on the GPU.'],
    ['Compute shader: GPU-программа для общих вычислений, не привязанная к vertex/fragment pipeline.', 'Повышение резкости усиливает мелкие детали. Слишком высокое значение создаёт ореолы.', 'Sharpening enhances fine detail. High values can produce halos.'],
    ['Фокусное расстояние (FOV)', 'Угол обзора', 'Field of view'],
    ['Размер диафрагмы (апертура)', 'Открытие диафрагмы', 'Aperture opening'],
    ['Дистанция фокуса', 'Дистанция фокусировки', 'Focus distance'], ['Auto Focus', 'Автофокус', 'Autofocus'],
    ['Камера от 3 лица', 'Камера от третьего лица', 'Third-person camera'], ['Дрожание камеры', 'Камера с рук', 'Handheld camera'],
    ['Анимация героя (просмотр)', 'Просмотр анимации персонажа', 'Character animation preview'],
    ['Авто (игра)', 'Автоматически, по движению', 'Automatic, based on movement'],
    ['Idle / breathing', 'Покой и дыхание', 'Idle and breathing'], ['Running', 'Бег', 'Running'],
    ['Running sprint', 'Спринт', 'Sprinting'], ['Jumping', 'Прыжок', 'Jumping'], ['Running jump', 'Прыжок с разбега', 'Running jump'], ['Falling', 'Падение', 'Falling'],
    ['Physics', 'Физика', 'Physics'], ['Physics backend', 'Движок физики', 'Physics engine'],
    ['Jolt (default)', 'Jolt (по умолчанию)', 'Jolt (default)'], ['WASM', 'Резервный WASM', 'WASM fallback'], ['JS', 'Резервный JavaScript', 'JavaScript fallback'],
    ['Fallback: Jolt → WASM → JS. World positions in double; WASM uses surface-relative local step.', 'При недоступности Jolt используется WASM, затем JavaScript. Для точности на планете физика работает в локальных координатах.', 'If Jolt is unavailable, falls back to WASM, then JavaScript. Local coordinates preserve precision at planetary scale.'],
    ['Гравитация (k · g)', 'Сила гравитации', 'Gravity strength'], ['Упругость пола', 'Упругость пола', 'Floor restitution'], ['Упругость объектов', 'Упругость объектов', 'Object restitution'],
    ['Water waves (Lake)', 'Волны на озере', 'Lake waves'],
    ['Experimental linear waves. Breaking crests, foam and spray are not implemented yet.', 'Экспериментальные линейные волны. В этой сборке обрушение гребней, пена и брызги ещё не реализованы.', 'Experimental linear waves. Breaking crests, foam and spray are not implemented in this build.'],
    ['Wave strength', 'Сила волн', 'Wave strength'], ['Wind speed', 'Скорость ветра', 'Wind speed'],
    ['Wind direction (+east toward +south)', 'Направление ветра (0°: восток; 90°: юг)', 'Wind direction (0°: east; 90°: south)'],
    ['Map provider', 'Диагностика рельефа', 'Terrain diagnostics'], ['Nextzen / Terrain Tiles layer', 'Диагностический слой Nextzen / AWS', 'Nextzen / AWS diagnostic layer'],
    ['API key', 'Ключ доступа', 'API key'], ['Terrain tile zoom', 'Детализация тайлов рельефа', 'Terrain tile zoom'], ['Provider status', 'Состояние загрузки', 'Loading status'],
    ['Диагностика загрузки Nextzen/AWS normal + terrarium tiles: превью и локальный overlay. Это не фототайлы и не глобальный LOD-рельеф. Локальная DEM-геометрия в сцене «Земля» загружается отдельно и не зависит от этого переключателя.', 'Диагностика тайлов высот Nextzen/AWS: превью и локальный слой. Это не фотографии поверхности и не рельеф всей планеты. Рельеф сцены «Земля» загружается отдельно.', 'Nextzen/AWS elevation-tile preview and local overlay. Not surface imagery or global planetary terrain. The Earth scene loads its terrain separately.'],
    ['World objects', 'Объекты мира (справка)', 'World objects (reference)'],
    ['Сцена собирается как коллекция объектов: spheres, gravity body, sun, atmosphere addon, cloud layer, star background и boxes/house. Следующий шаг — редактировать свойства каждого объекта прямо отсюда.', 'Свойства объектов перечислены для справки. Редактирование объектов в этой панели пока недоступно.', 'Object properties are listed for reference. Editing objects in this panel is not available yet.'],
    ['Spheres', 'Шары', 'Spheres'], ['Gravity body', 'Планета', 'Planet'], ['Boxes / house', 'Блоки и дом', 'Blocks and house'],
    ['color, mass, radius, bounce, friction, reflectivity, roughness', 'Цвет, масса, радиус, упругость, трение, отражение, шероховатость', 'Color, mass, radius, restitution, friction, reflectivity, roughness'],
    ['mass, radius, day texture, night texture, atmosphere addon', 'Масса, радиус, дневная и ночная текстуры, атмосфера', 'Mass, radius, day and night textures, atmosphere'],
    ['size, color, collision, roughness, reflectivity', 'Размер, цвет, столкновения, шероховатость, отражение', 'Size, color, collisions, roughness, reflectivity'],
    ['Sun', 'Солнце', 'Sun'], ['Sun light', 'Солнечный свет', 'Sunlight'], ['Sun elevation', 'Высота солнца над горизонтом', 'Sun elevation'],
    ['Sun azimuth', 'Направление солнца по горизонту', 'Sun azimuth'], ['Sun intensity', 'Яркость солнца', 'Sun intensity'],
    ['Sun light: directional light, как солнце на бесконечном расстоянии. Azimuth: поворот по горизонту, elevation: высота над горизонтом.', 'Высота задаёт положение над горизонтом, азимут — направление по горизонту. Солнце освещает сцену параллельными лучами.', 'Elevation is the angle above the horizon; azimuth is the direction along it. Sunlight uses parallel rays.'],
    ['Atmosphere', 'Атмосфера', 'Atmosphere'], ['Atmosphere density', 'Плотность атмосферы', 'Atmosphere density'], ['Atmosphere thickness', 'Толщина атмосферы', 'Atmosphere thickness'],
    ['Atmosphere color R', 'Цвет атмосферы: красный', 'Atmosphere tint: red'], ['Atmosphere color G', 'Цвет атмосферы: зелёный', 'Atmosphere tint: green'], ['Atmosphere color B', 'Цвет атмосферы: синий', 'Atmosphere tint: blue'],
    ['Atmosphere: слой рассеяния света. Density: множитель физической плотности, thickness: множитель верхней границы около 100 км. Цвет неба получается из Rayleigh/Mie scattering.', 'Атмосфера рассеивает свет. Плотность и толщина задаются относительно базовых значений; 100% толщины соответствует примерно 100 км.', 'The atmosphere scatters light. Density and thickness are relative to baseline values; 100% thickness is approximately 100 km.'],
    ['Cloud layer', 'Облачный слой', 'Cloud layer'], ['Cloud bottom, m', 'Нижняя граница облаков', 'Cloud base altitude'], ['Cloud top, m', 'Верхняя граница облаков', 'Cloud top altitude'], ['Cloud density', 'Плотность облаков', 'Cloud density'],
    ['Local light', 'Локальный свет', 'Local light'], ['Яркость света', 'Яркость света', 'Light intensity'],
    ['Цвет света R', 'Цвет света: красный', 'Light color: red'], ['Цвет света G', 'Цвет света: зелёный', 'Light color: green'], ['Цвет света B', 'Цвет света: синий', 'Light color: blue'],
    ['Ambient', 'Фоновое освещение', 'Ambient lighting'], ['Ambient Method', 'Модель фонового света', 'Ambient light model'],
    ['Flat', 'Равномерный свет', 'Uniform light'], ['Hemi', 'Свет неба и земли', 'Sky and ground light'],
    ['Shadows', 'Тени', 'Shadows'], ['Тени', 'Тени', 'Shadows'], ['Shadow Method', 'Метод расчёта теней', 'Shadow method'],
    ['Hard', 'Жёсткие', 'Hard shadows'], ['Multipoint', 'Несколько лучей', 'Multiple ray samples'], ['Analytic', 'Аналитические', 'Analytic shadows'],
    ['Character shadow updates', 'Обновление теней персонажа', 'Character shadow updates'],
    ['CPU', 'На CPU', 'CPU'], ['GPU (experimental)', 'GPU (экспериментально)', 'GPU (experimental)'],
    ['Same full mesh on CPU or GPU. Applies on next scene entry.', 'Тот же полный меш на CPU или GPU. Применяется при следующем входе в сцену.', 'Same full mesh on CPU or GPU. Applies on next scene entry.'],
    ['Character shadows start with the scene. Selection applies on scene entry.', 'Тени персонажа запускаются со сценой. Выбор применяется при входе в сцену.', 'Character shadows start with the scene. Selection applies on scene entry.'],
    ['Character shadows: CPU. Selection applies on next scene entry.', 'Тени персонажа: CPU. Выбор применяется при следующем входе в сцену.', 'Character shadows: CPU. Selection applies on next scene entry.'],
    ['Character shadows: GPU. Selection applies on next scene entry.', 'Тени персонажа: GPU. Выбор применяется при следующем входе в сцену.', 'Character shadows: GPU. Selection applies on next scene entry.'],
    ['GPU character shadows unavailable. Using the full mesh on CPU.', 'GPU-тени персонажа недоступны. Полный меш рассчитывается на CPU.', 'GPU character shadows unavailable. Using the full mesh on CPU.'],
    ['No character in this scene. No character GPU work is loaded.', 'В этой сцене нет персонажа. Работа GPU для персонажа не загружается.', 'No character in this scene. No character GPU work is loaded.'],
    ['Graphics Compare', 'Сравнение графики', 'Graphics comparison'], ['Split compare', 'Два изображения рядом', 'Side-by-side comparison'],
    ['Split compare draws the same camera twice: left and right use separate render overrides. Post effects that operate on the full final frame stay global.', 'Слева и справа — одна камера с разными настройками. Эффекты для всего итогового кадра остаются общими. Увеличивает нагрузку.', 'Uses the same camera with different settings on each side. Full-frame effects remain shared. Increases rendering cost.'],
    ['Left View', 'Слева', 'Left view'], ['Right View', 'Справа', 'Right view'], ['Shadow', 'Тени', 'Shadows'], ['Solver', 'Метод рендеринга', 'Rendering method'],
    ['Current', 'Как в основных настройках', 'Use main settings'], ['Ray tracing', 'Трассировка лучей', 'Ray tracing'], ['Path tracing', 'Трассировка путей', 'Path tracing'],
    ['DOF', 'Размытие вне фокуса', 'Depth of field'], ['Multiply', 'Многократные выборки', 'Multiple samples'], ['Noise', 'Шумовые выборки', 'Noise samples'], ['Smooth GPU', 'Плавное размытие на GPU', 'Smooth GPU blur'],
    ['Pro Render', 'Многопроходный рендеринг', 'Multi-pass rendering'], ['Pro Render (multi-pass)', 'Рендеринг Pro Render', 'Pro Render'],
    ['Pro Render: trace → direct → glass → specular → glossy → indirect → atmosphere → output. Core passes compile at boot; reflection passes compile in the background.', 'Свет, стекло, отражения и атмосфера рассчитываются отдельными проходами. Основные шейдеры загружаются при запуске сцены, отражения — в фоне.', 'Light, glass, reflections and atmosphere use separate passes. Core shaders load at scene startup; reflections compile in the background.'],
    ['Render Solver', 'Трассировка', 'Ray transport'],
    ['Ray tracing: первичные лучи, прямой свет, тени и отражения. Path tracing: прогрессивная трассировка путей для рассеянного света от атмосферы, дверей, окон и будущего color bleeding.', 'Трассировка лучей: прямой свет, тени и отражения. Трассировка путей: накопление выборок рассеянного света; требует времени для стабилизации изображения.', 'Ray tracing calculates direct light, shadows and reflections. Path tracing accumulates scattered-light samples and needs time to converge.'],
    ['Reflections', 'Отражения', 'Reflections'], ['Отражения', 'Отражения', 'Reflections'], ['Умные отражения', 'Оптимизация отражений', 'Reflection optimization'],
    ['Reflection Blur', 'Размытие отражений', 'Reflection blur'], ['Poisson', 'Выборки Пуассона', 'Poisson samples'], ['Отражать тени', 'Тени в отражениях', 'Shadows in reflections'], ['Дистанция отражений', 'Максимальная дистанция отражений', 'Maximum reflection distance'],
    ['Motion / Post FX', 'Изображение и эффекты', 'Image and effects'], ['Размер пикселя (1-4)', 'Снижение разрешения (делитель)', 'Resolution downscale factor'],
    ['Размер пикселя снижает внутреннее разрешение рендера. 1 = native, 2 = в 2 раза меньше по ширине и высоте.', '1×: полное разрешение. 2×: вдвое меньше по каждой стороне (четверть пикселей). Больше значение — меньше нагрузка и детализация.', '1× uses full resolution. 2× halves both dimensions (one quarter of the pixels). Higher values reduce workload and detail.'],
    ['Procedural mip filtering', 'Сглаживание дальних узоров', 'Distant pattern filtering'],
    ['Procedural mip filtering: антиалиасинг процедурных шахмат. Mip filtering усредняет дальние клетки, чтобы убрать муар и шум на горизонте.', 'Усредняет мелкие клетки процедурных узоров вдали, уменьшая муар и мерцание.', 'Averages distant procedural pattern details to reduce moire and flickering.'],
    ['WebGPU Upscaler', 'Масштабирование изображения', 'Image upscaling'],
    ['Upscaler: сцена считается в пониженном разрешении; отдельный проход восстанавливает полный кадр кубическим фильтром. Без временного накопления.', 'Сцена считается в пониженном разрешении; отдельный проход восстанавливает полный кадр кубическим фильтром. Без временного накопления.', 'Renders at reduced resolution, then reconstructs the full image in a separate cubic-filter pass. No temporal accumulation.'],
    ['FG Lite', 'Промежуточные кадры (эксперимент)', 'Intermediate frames (experimental)'], ['FG Mode', 'Метод промежуточных кадров', 'Intermediate frame method'],
    ['Hold', 'Повтор предыдущего кадра', 'Repeat previous frame'], ['Reproject', 'Перепроекция предыдущего кадра', 'Reproject previous frame'], ['Render FPS', 'Частота полных кадров', 'Full-render frame rate'],
    ['Render FPS: частота полного ray-pass (WebGPU). Между проходами — frame generation.', 'Частота полного расчёта сцены. Между полными кадрами используются промежуточные, если они включены.', 'Frequency of full scene rendering. Intermediate frames are used between full frames when enabled.'],
    ['FG: Frame Generation, дорисовка промежуточных кадров. Reproject сдвигает прошлый кадр по screen-space motion estimate; полный per-pixel motion vector pass будет следующим уровнем.', 'Перепроекция сдвигает прошлое изображение по оценке движения. Это экспериментальный метод, а не полноценная генерация новых кадров.', 'Reprojection shifts the previous image using estimated motion. This is experimental, not full new-frame generation.'],
    ['Temporal blend', 'Накопление предыдущих кадров', 'Temporal accumulation'],
    ['Temporal blend: смешивание кадра с history buffer (EMA). Для path tracing — накопление сэмплов.', 'Смешивает текущий кадр с предыдущими. Уменьшает шум, но может оставлять шлейфы. Для трассировки путей накапливает выборки.', 'Blends current and previous frames. Reduces noise but may leave trails. Accumulates samples for path tracing.'],
    ['Motion blur', 'Размытие движения', 'Motion blur'],
    ['Motion blur: размытие по экранному смещению камеры, объектов и анимации за выдержку. 100% = затвор 180°, 35% = 63°. Почти неподвижная проекция остаётся резкой независимо от мировой скорости и расстояния.', 'Размытие по движению на экране за выдержку. 100%: угол затвора 180°. Неподвижные на экране объекты должны оставаться резкими.', 'Blur follows screen-space motion during exposure. 100% is a 180° shutter angle. Objects stationary on screen should remain sharp.'],
    ['Glow', 'Свечение ярких участков', 'Bloom'], ['Lens ghosts', 'Блики объектива', 'Lens ghosts'], ['Lens streak', 'Лучи от ярких источников', 'Lens streaks'],
    ['Режим боке (DOF)', 'Размытие вне фокуса (боке)', 'Depth-of-field blur (bokeh)'], ['Animate noise samples', 'Обновлять шумовые выборки', 'Resample noise each frame'],
    ['Animate noise samples: пересэмпливает шумное боке каждый кадр, чтобы motion/temporal accumulation усреднял шум в гладкое размытие.', 'Обновляет выборки боке каждый кадр. Накопление кадров сглаживает полученный шум.', 'Resamples bokeh each frame. Temporal accumulation smooths the resulting noise.'],
    ['DOF: Depth of Field, размытие вне плоскости фокуса. AA: Anti-Aliasing, сглаживание краев. ISO: автоэкспозиция.', 'Боке размывает объекты вне фокуса. Сглаживание уменьшает ступеньки по краям. Автоэкспозиция подстраивает яркость изображения.', 'Depth of field blurs out-of-focus objects. Anti-aliasing reduces jagged edges. Auto exposure adjusts image brightness.'],
    ['Auto ISO', 'Автоэкспозиция', 'Auto exposure'], ['Post AA', 'Сглаживание краёв', 'Edge anti-aliasing'], ['Прицел', 'Прицел', 'Crosshair'],
    ['Post AA сглаживает контрастные края пространственным фильтром. Работает и при апскейле; не восстанавливает потерянные субпиксельные детали.', 'Сглаживает контрастные края пространственным фильтром, в том числе при апскейле. Не восстанавливает потерянные субпиксельные детали.', 'Spatial filtering smooths high-contrast edges, including during upscaling. It cannot recover missing subpixel details.'],
    ['Stereo', 'Стереоскопия', 'Stereoscopy'], ['3D', 'Стереоскопическое изображение', 'Stereoscopic image'], ['Дистанция глаз', 'Расстояние между камерами', 'Camera separation'],
  ];
  const catalog = new Map(entries.map(([key, ru, en]) => [key, { ru, en }]));
  const normalize = text => text.replace(/\s+/g, ' ').trim();
  function translate(key, language) { return catalog.get(normalize(key))?.[language] ?? key; }
  const STORAGE_KEY = 'air-landing-lang';
  function getLanguage() {
    try { return localStorage.getItem(STORAGE_KEY) === 'en' ? 'en' : 'ru'; } catch { return 'ru'; }
  }
  function attach(panel) {
    const nodes = [];
    const walker = document.createTreeWalker(panel, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (node.parentElement.closest('.rangeReadout, #rhiBackendStatus, #physicsBackendStatus, #terrainProviderStatus')) continue;
      const key = normalize(node.nodeValue);
      if (catalog.has(key)) nodes.push({ node, key });
    }
    const selector = document.createElement('select');
    selector.id = 'settingsLanguage';
    for (const [value, text] of [['ru', 'Русский'], ['en', 'English']]) {
      const option = document.createElement('option'); option.value = value; option.textContent = text; selector.appendChild(option);
    }
    panel.querySelector('.settingsHeader').appendChild(selector);
    const states = Array.from(panel.querySelectorAll('input[type="checkbox"]'), input => {
      const state = document.createElement('span'); state.className = 'settingState';
      input.parentElement.appendChild(state);
      input.addEventListener('change', update);
      input.addEventListener('input', update);
      return { input, state };
    });
    let language = getLanguage();
    const menuOnly = !sessionStorage.getItem('glActiveScene');
    function update() {
      for (const { input, state } of states) {
        state.textContent = language === 'ru' ? (input.checked ? 'Включено' : 'Выключено') : (input.checked ? 'On' : 'Off');
        state.dataset.enabled = String(input.checked);
      }
    }
    function apply(value) {
      language = value === 'en' ? 'en' : 'ru';
      selector.value = language;
      document.documentElement.lang = language;
      panel.lang = language;
      panel.setAttribute('aria-label', language === 'ru' ? 'Настройки движка' : 'Engine settings');
      panel.querySelector('[role="tablist"]').setAttribute('aria-label', language === 'ru' ? 'Разделы настроек' : 'Settings sections');
      selector.setAttribute('aria-label', language === 'ru' ? 'Язык интерфейса' : 'Interface language');
      for (const { node, key } of nodes) node.nodeValue = translate(key, language);
      document.getElementById('settingsBtn').textContent = translate('Settings', language);
      const keyInput = document.getElementById('googleMapsApiKey');
      keyInput.placeholder = language === 'ru' ? 'Для тайлов AWS ключ не нужен' : 'No key required for AWS terrain tiles';
      document.getElementById('terrainProviderPreview').alt = language === 'ru' ? 'Превью загруженного тайла рельефа' : 'Loaded terrain tile preview';
      if (menuOnly) {
        document.getElementById('physicsBackendStatus').textContent = language === 'ru' ? 'Запустится со сценой' : 'Starts with scene';
        document.getElementById('rhiBackendStatus').textContent = language === 'ru' ? 'GPU не запущен' : 'GPU not started';
        document.getElementById('terrainProviderStatus').textContent = language === 'ru' ? 'Не загружается в меню' : 'Not loaded in menu';
      }
      update();
      panel.dispatchEvent(new Event('air:settings-language'));
    }
    selector.addEventListener('change', () => {
      try { localStorage.setItem(STORAGE_KEY, selector.value); } catch {}
      apply(selector.value);
    });
    window.addEventListener('storage', event => { if (event.key === STORAGE_KEY) apply(getLanguage()); });
    apply(language);
    return { getLanguage: () => language, apply };
  }
  window.EngineSettingsLocale = { attach, translate, getLanguage };
})();
