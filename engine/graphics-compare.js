(function () {
  function byId(id) {
    return document.getElementById(id);
  }

  function shadowMethodValue(value) {
    if (value === 'hard') return 0;
    if (value === 'poisson') return 2;
    return 3;
  }

  function dofModeValue(value) {
    if (value === 'multiply') return 1;
    if (value === 'noise') return 2;
    if (value === 'smoothGpu') return 3;
    return 0;
  }

  function solverModeValue(value) {
    return value === 'path' ? 1 : 0;
  }

  function createGraphicsCompare({ onChange } = {}) {
    const elements = {
      enabled: byId('compareMode'),
      leftShadow: byId('compareLeftShadow'),
      rightShadow: byId('compareRightShadow'),
      leftDof: byId('compareLeftDof'),
      rightDof: byId('compareRightDof'),
      leftSolver: byId('compareLeftSolver'),
      rightSolver: byId('compareRightSolver'),
      leftReflections: byId('compareLeftReflections'),
      rightReflections: byId('compareRightReflections'),
      leftAtmosphere: byId('compareLeftAtmosphere'),
      rightAtmosphere: byId('compareRightAtmosphere'),
      leftSun: byId('compareLeftSun'),
      rightSun: byId('compareRightSun'),
      labels: byId('compareLabels'),
    };
    const state = {
      enabled: elements.enabled?.checked || false,
      left: {},
      right: {},
    };

    function readSide(prefix) {
      const shadow = elements[`${prefix}Shadow`]?.value || 'analytic';
      const dof = elements[`${prefix}Dof`]?.value || 'inherit';
      const solver = elements[`${prefix}Solver`]?.value || 'inherit';
      return {
        shadowMethod: shadowMethodValue(shadow),
        dofMode: dof === 'inherit' ? null : dofModeValue(dof),
        renderSolverMode: solver === 'inherit' ? null : solverModeValue(solver),
        enableReflections: elements[`${prefix}Reflections`]?.checked ? 1.0 : 0.0,
        enableAtmosphere: elements[`${prefix}Atmosphere`]?.checked ? 1.0 : 0.0,
        enableSun: elements[`${prefix}Sun`]?.checked ? 1.0 : 0.0,
      };
    }

    function refresh({ silent = false } = {}) {
      state.enabled = elements.enabled?.checked || false;
      state.left = readSide('left');
      state.right = readSide('right');
      if (elements.labels) {
        elements.labels.classList.toggle('hidden', !state.enabled);
      }
      if (!silent && onChange) onChange();
    }

    function bind() {
      for (const element of Object.values(elements)) {
        if (!element || element === elements.labels) continue;
        element.addEventListener('change', refresh);
        element.addEventListener('input', refresh);
      }
      refresh({ silent: true });
    }

    function apply(base, side) {
      if (!state.enabled) return base;
      const overrides = state[side] || {};
      const next = { ...base };
      for (const [key, value] of Object.entries(overrides)) {
        if (value !== null && value !== undefined) next[key] = value;
      }
      return next;
    }

    function makeViews(baseView, width, height) {
      if (!state.enabled) {
        return [{ side: 'base', frameSide: 'left', view: { ...baseView, x: 0, y: 0, width, height, resolutionWidth: width, resolutionHeight: height, eyeOffsetX: 0 } }];
      }
      const halfW = Math.floor(width / 2);
      return [
        { side: 'left', frameSide: 'left', view: { ...baseView, x: 0, y: 0, width: halfW, height, resolutionWidth: halfW, resolutionHeight: height, eyeOffsetX: 0 } },
        { side: 'right', frameSide: 'right', view: { ...baseView, x: halfW, y: 0, width: width - halfW, height, resolutionWidth: width - halfW, resolutionHeight: height, eyeOffsetX: halfW } },
      ];
    }

    return { state, bind, apply, makeViews };
  }

  window.EngineGraphicsCompare = { createGraphicsCompare };
})();
