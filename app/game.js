/* Wreck Yard — a Matter.js physics sandbox. Original code, no network use.
 * All layout positions are fixed constants, so the opening scene is identical
 * on every load. */
(function () {
  'use strict';

  var Engine = Matter.Engine,
      Render = Matter.Render,
      Runner = Matter.Runner,
      Bodies = Matter.Bodies,
      Body = Matter.Body,
      Composite = Matter.Composite,
      Constraint = Matter.Constraint,
      Mouse = Matter.Mouse,
      MouseConstraint = Matter.MouseConstraint,
      Query = Matter.Query,
      Events = Matter.Events,
      Vector = Matter.Vector;

  var W = 1280, H = 800;
  var FLOOR_Y = 760;
  var KNOCK_DIST = 60;          // px a tracked block must move to count as knocked
  var EXPLODE_RADIUS = 280;
  var EXPLODE_POWER = 0.09;

  var COLORS = {
    box: '#f5a623',
    ball: '#4da3ff',
    plank: '#b07a3f',
    wheel: '#8a94a6',
    tower: '#e5534b',
    bridge: '#c98a4b',
    wrecking: '#2f333a',
    ground: '#3a4150',
    support: '#5a6270',
    pin: '#9b59b6',
    rope: '#d7dee8',
    domino: '#b388ff',
    castle: '#d97b6c',
    castleTop: '#e8a33d',
    seesaw: '#8a94a6',
    catapult: '#7a5c2e',
    catapultBall: '#ff6b4a'
  };

  var canvas = document.getElementById('world');
  var engine = Engine.create();
  engine.gravity.y = 1;
  engine.gravity.x = 0;

  var render = Render.create({
    canvas: canvas,
    engine: engine,
    options: {
      width: W,
      height: H,
      wireframes: false,
      background: '#20262e',
      pixelRatio: 1,
      showAngleIndicator: false
    }
  });

  var mouse = Mouse.create(canvas);
  // NOTE: MouseConstraint.create takes (engine, options) — engine first.
  var mouseConstraint = MouseConstraint.create(engine, {
    mouse: mouse,
    constraint: { stiffness: 0.2, render: { visible: false } }
  });
  // Note: Matter.Mouse already maps CSS pixels to the canvas's internal
  // 1280x800 space (it divides by clientWidth / canvas width), so no extra
  // mouse scaling is needed even though the canvas is CSS-scaled.

  var runner = Runner.create();
  Runner.run(runner, engine);
  Render.run(render);

  // ---------------------------------------------------------------- state
  var state = {
    tool: 'select',       // select | box | ball | plank | wheel | explode | delete | rope | pin
    paused: false,
    gravityMag: 1,
    gravityDir: 'down',   // down | up | left | right
    prevGravityMag: 1,
    selected: null,
    score: 0,
    knocked: 0,
    scene: 'default',     // default | castle | seesaw | dominoes
    challenge: null,      // active challenge record, or null in free play
    challengeBest: {},    // challenge id -> best star count earned this session
    ropes: [],            // { constraint, label } player-made rope links
    ropePending: null,    // { body } | { point } while aiming a rope
    pinned: [],           // bodies pinned in place with the pin tool
    wind: 0,              // -1 (full left) .. 1 (full right)
    catapultAngle: 35,    // degrees above horizontal
    catapultPower: 18,    // launch speed, 5..30
    catapultShots: 0
  };

  var tracked = [];       // { body, startX, startY, knocked }
  var particles = [];     // explosion debris, drawn in afterRender
  var flashes = [];       // explosion flash rings
  var wreckingBall = null;
  var craneAnchor = { x: 640, y: 70 };
  var spawnedBodies = []; // bodies the player added (for Clear)
  var lastKnockCheck = 0;

  // ---------------------------------------------------------------- helpers
  function $(id) { return document.getElementById(id); }

  function canvasPoint(e) {
    var rect = canvas.getBoundingClientRect();
    return {
      x: (e.clientX - rect.left) * (W / rect.width),
      y: (e.clientY - rect.top) * (H / rect.height)
    };
  }

  function addTracked(body) {
    tracked.push({ body: body, startX: body.position.x, startY: body.position.y, knocked: false });
  }

  function spawnBody(type, x, y) {
    var body = null;
    if (type === 'box') {
      body = Bodies.rectangle(x, y, 52, 52, { render: { fillStyle: COLORS.box } });
    } else if (type === 'ball') {
      body = Bodies.circle(x, y, 28, { restitution: 0.55, render: { fillStyle: COLORS.ball } });
    } else if (type === 'plank') {
      body = Bodies.rectangle(x, y, 130, 16, { render: { fillStyle: COLORS.plank } });
    } else if (type === 'wheel') {
      body = Bodies.circle(x, y, 32, {
        friction: 0.9, frictionStatic: 1.0, restitution: 0.15,
        render: { fillStyle: COLORS.wheel }
      });
    }
    if (!body) return null;
    body.label = 'spawned-' + type;
    Composite.add(engine.world, body);
    spawnedBodies.push(body);
    return body;
  }

  // ---------------------------------------------------------------- scene
  // Static shell shared by every scene: floor, walls, ceiling, crane arm.
  function buildShell() {
    var ground = Bodies.rectangle(W / 2, FLOOR_Y + 20, W + 40, 40, {
      isStatic: true, label: 'ground', render: { fillStyle: COLORS.ground }
    });
    var leftWall = Bodies.rectangle(-20, H / 2, 40, H * 2, {
      isStatic: true, label: 'wall', render: { fillStyle: COLORS.ground }
    });
    var rightWall = Bodies.rectangle(W + 20, H / 2, 40, H * 2, {
      isStatic: true, label: 'wall', render: { fillStyle: COLORS.ground }
    });
    var ceiling = Bodies.rectangle(W / 2, -20, W + 40, 40, {
      isStatic: true, label: 'ceiling', render: { fillStyle: COLORS.ground }
    });
    Composite.add(engine.world, [ground, leftWall, rightWall, ceiling]);

    // Crane arm across the top.
    var crane = Bodies.rectangle(W / 2, 44, 900, 22, {
      isStatic: true, label: 'crane', render: { fillStyle: COLORS.support }
    });
    var cranePost = Bodies.rectangle(190, 150, 22, 220, {
      isStatic: true, label: 'crane', render: { fillStyle: COLORS.support }
    });
    Composite.add(engine.world, [crane, cranePost]);
  }

  function buildScene() {
    buildShell();

    // Tower of stacked boxes (left-center), fixed pyramid layout.
    var towerX = 470, box = 54, gap = 2;
    var rows = [4, 3, 3, 2, 1];
    rows.forEach(function (count, r) {
      var y = FLOOR_Y - box / 2 - r * (box + gap);
      var rowW = count * (box + gap) - gap;
      for (var i = 0; i < count; i++) {
        var x = towerX - rowW / 2 + box / 2 + i * (box + gap);
        var b = Bodies.rectangle(x, y, box, box, {
          render: { fillStyle: COLORS.tower }
        });
        b.label = 'tower-block';
        Composite.add(engine.world, b);
        addTracked(b);
      }
    });

    // Bridge: two supports + planks spanning the gap (right side).
    var sup1 = Bodies.rectangle(880, FLOOR_Y - 55, 36, 110, {
      isStatic: true, label: 'support', render: { fillStyle: COLORS.support }
    });
    var sup2 = Bodies.rectangle(1150, FLOOR_Y - 55, 36, 110, {
      isStatic: true, label: 'support', render: { fillStyle: COLORS.support }
    });
    Composite.add(engine.world, [sup1, sup2]);
    var bridgeY = FLOOR_Y - 118;
    // One long deck plank spanning both supports, with four short cross
    // planks laid on top of it — a segmented plank bridge with no overlaps
    // or constraints, so it sits perfectly still until something hits it.
    var deck = Bodies.rectangle(1015, bridgeY, 280, 14, {
      render: { fillStyle: COLORS.bridge }
    });
    deck.label = 'bridge-plank';
    Composite.add(engine.world, deck);
    addTracked(deck);
    [915, 980, 1045, 1110].forEach(function (x) {
      var p = Bodies.rectangle(x, bridgeY - 13, 60, 12, {
        render: { fillStyle: COLORS.bridge }
      });
      p.label = 'bridge-plank';
      Composite.add(engine.world, p);
      addTracked(p);
    });

    // Wrecking ball on a rope from the crane, hanging over the tower.
    wreckingBall = Bodies.circle(640, 330, 42, {
      density: 0.02, frictionAir: 0.008,
      render: { fillStyle: COLORS.wrecking }
    });
    wreckingBall.label = 'wrecking-ball';
    Composite.add(engine.world, wreckingBall);
    Composite.add(engine.world, Constraint.create({
      pointA: { x: craneAnchor.x, y: craneAnchor.y },
      bodyB: wreckingBall,
      length: 260, stiffness: 1, damping: 0.01,
      render: { visible: false }
    }));

    updateKnocked(true);
  }

  // Castle / fort scene: two block towers joined by a wall, battlements on
  // top, and a wrecking ball hanging from the crane to bring it all down.
  function buildCastle() {
    buildShell();
    var box = 54, gap = 2;

    // Left tower: 3-wide base tapering to a single battlement block.
    var leftX = 380;
    [3, 3, 2, 1].forEach(function (count, r) {
      var y = FLOOR_Y - box / 2 - r * (box + gap);
      var rowW = count * (box + gap) - gap;
      for (var i = 0; i < count; i++) {
        var x = leftX - rowW / 2 + box / 2 + i * (box + gap);
        var b = Bodies.rectangle(x, y, box, box, {
          render: { fillStyle: COLORS.castle }
        });
        b.label = 'castle-block';
        Composite.add(engine.world, b);
        addTracked(b);
      }
    });

    // Right tower, mirrored.
    var rightX = 860;
    [3, 3, 2, 1].forEach(function (count, r) {
      var y = FLOOR_Y - box / 2 - r * (box + gap);
      var rowW = count * (box + gap) - gap;
      for (var i = 0; i < count; i++) {
        var x = rightX - rowW / 2 + box / 2 + i * (box + gap);
        var b = Bodies.rectangle(x, y, box, box, {
          render: { fillStyle: COLORS.castle }
        });
        b.label = 'castle-block';
        Composite.add(engine.world, b);
        addTracked(b);
      }
    });

    // Curtain wall between the towers: two stacked rows of wide blocks.
    var wallY = FLOOR_Y - box / 2;
    [0, 1].forEach(function (r) {
      var y = wallY - r * (box + gap);
      for (var i = 0; i < 4; i++) {
        var x = 520 + i * (box + gap) + box / 2;
        var w = Bodies.rectangle(x, y, box, box, {
          render: { fillStyle: COLORS.castle }
        });
        w.label = 'castle-block';
        Composite.add(engine.world, w);
        addTracked(w);
      }
    });

    // Golden battlement caps crowning each tower.
    [[380, 4], [860, 4]].forEach(function (pair) {
      var x = pair[0];
      var y = FLOOR_Y - box / 2 - pair[1] * (box + gap);
      var cap = Bodies.rectangle(x, y, box + 14, 26, {
        render: { fillStyle: COLORS.castleTop }
      });
      cap.label = 'castle-block';
      Composite.add(engine.world, cap);
      addTracked(cap);
    });

    // Wrecking ball over the curtain wall, hung from the crane.
    wreckingBall = Bodies.circle(620, 330, 42, {
      density: 0.02, frictionAir: 0.008,
      render: { fillStyle: COLORS.wrecking }
    });
    wreckingBall.label = 'wrecking-ball';
    Composite.add(engine.world, wreckingBall);
    Composite.add(engine.world, Constraint.create({
      pointA: { x: craneAnchor.x, y: craneAnchor.y },
      bodyB: wreckingBall,
      length: 260, stiffness: 1, damping: 0.01,
      render: { visible: false }
    }));

    updateKnocked(true);
  }

  // Seesaw scene: a long plank balanced on a static triangular fulcrum,
  // with a stack of boxes on one end and a ball waiting on the other.
  function buildSeesaw() {
    buildShell();
    var midX = 640;

    // Triangular fulcrum, apex up, base planted just into the floor so the
    // apex meets the underside of the beam exactly.
    var fulcrum = Bodies.polygon(midX, FLOOR_Y - 29, 3, 80, {
      isStatic: true, angle: -Math.PI / 2,
      label: 'fulcrum', render: { fillStyle: COLORS.support }
    });
    Composite.add(engine.world, fulcrum);

    // The seesaw plank itself, resting on the fulcrum's point.
    var plankY = FLOOR_Y - 118;
    var beam = Bodies.rectangle(midX, plankY, 460, 18, {
      friction: 0.6, render: { fillStyle: COLORS.seesaw }
    });
    beam.label = 'seesaw-beam';
    Composite.add(engine.world, beam);
    addTracked(beam);

    // A small stack of boxes on the left end to tip it down.
    var box = 46;
    [0, 1].forEach(function (r) {
      var b = Bodies.rectangle(midX - 180, plankY - 9 - box / 2 - r * (box + 2), box, box, {
        render: { fillStyle: COLORS.tower }
      });
      b.label = 'seesaw-block';
      Composite.add(engine.world, b);
      addTracked(b);
    });

    // A heavy ball on the right end, ready to roll off when the beam tips.
    var ball = Bodies.circle(midX + 185, plankY - 39, 30, {
      restitution: 0.5, render: { fillStyle: COLORS.ball }
    });
    ball.label = 'seesaw-ball';
    Composite.add(engine.world, ball);
    addTracked(ball);

    // A lone box on the floor nearby, for knocking onto the beam.
    var loose = Bodies.rectangle(midX + 320, FLOOR_Y - 27, 54, 54, {
      render: { fillStyle: COLORS.box }
    });
    loose.label = 'seesaw-block';
    Composite.add(engine.world, loose);
    addTracked(loose);

    updateKnocked(true);
  }

  // Domino run scene: twelve dominoes in a gentle arc, plus a starter ball
  // parked behind the first domino. Tip one and watch the chain fall.
  function buildDominoes() {
    buildShell();
    var count = 12;
    var startX = 300, spacing = 62;
    for (var i = 0; i < count; i++) {
      var x = startX + i * spacing;
      var d = Bodies.rectangle(x, FLOOR_Y - 55, 18, 110, {
        friction: 0.4, restitution: 0.1,
        render: { fillStyle: COLORS.domino }
      });
      d.label = 'domino';
      Composite.add(engine.world, d);
      addTracked(d);
    }

    // Starter ball behind the first domino — give it a nudge to start.
    var starter = Bodies.circle(startX - 70, FLOOR_Y - 28, 28, {
      restitution: 0.5, render: { fillStyle: COLORS.catapultBall }
    });
    starter.label = 'domino-starter';
    Composite.add(engine.world, starter);
    addTracked(starter);

    // A finishing tower at the end of the run for the last domino to hit.
    var box = 46;
    [0, 1, 2].forEach(function (r) {
      var b = Bodies.rectangle(startX + count * spacing + 60, FLOOR_Y - box / 2 - r * (box + 2), box, box, {
        render: { fillStyle: COLORS.tower }
      });
      b.label = 'domino-block';
      Composite.add(engine.world, b);
      addTracked(b);
    });

    updateKnocked(true);
  }

  function clearWorld() {
    Composite.clear(engine.world, false, true);
    tracked = [];
    spawnedBodies = [];
    particles = [];
    flashes = [];
    wreckingBall = null;
    state.selected = null;
    state.score = 0;
    state.knocked = 0;
    state.ropes = [];
    state.ropePending = null;
    state.pinned = [];
    hideChallengeBanner();
  }

  function resetScene() {
    clearWorld();
    loadSceneBodies(state.scene);
    setStatus('Scene rebuilt — drag the wrecking ball and smash the tower.');
  }

  // Build only the scene bodies for the named scene (shell is separate).
  // Kept apart from buildScene so challenges and the scene picker can swap
  // scenes without touching the deterministic default opening scene.
  function loadSceneBodies(name) {
    if (name === 'castle') buildCastle();
    else if (name === 'seesaw') buildSeesaw();
    else if (name === 'dominoes') buildDominoes();
    else buildScene();
    updateKnocked(true);
  }

  // Swap to a named scene, ending any running challenge first.
  function loadScene(name) {
    if (state.challenge) endChallenge(false);
    state.scene = name;
    clearWorld();
    loadSceneBodies(name);
    syncSceneButtons();
    var names = { default: 'Yard', castle: 'Castle', seesaw: 'Seesaw', dominoes: 'Domino Run' };
    setStatus((names[name] || 'Yard') + ' scene loaded — build, pin, rope, or smash it.');
  }

  function syncSceneButtons() {
    document.querySelectorAll('[data-scene]').forEach(function (b) {
      b.classList.toggle('active', b.getAttribute('data-scene') === state.scene);
    });
  }

  function clearSpawned() {
    var removed = 0;
    spawnedBodies.slice().forEach(function (b) {
      state.ropes.slice().forEach(function (rope) {
        var c = rope.constraint;
        if (c.bodyA === b || c.bodyB === b) removeRope(rope);
      });
      Composite.remove(engine.world, b);
      removed++;
    });
    spawnedBodies = [];
    if (state.selected && spawnedBodies.indexOf(state.selected) === -1 &&
        Composite.get(engine.world, state.selected.id, 'body') === null) {
      state.selected = null;
    }
    // Re-count in case the selected body was among the removed ones.
    if (state.selected && !Composite.allBodies(engine.world).includes(state.selected)) {
      state.selected = null;
    }
    setStatus('Removed ' + removed + ' spawned ' + (removed === 1 ? 'body' : 'bodies') + '.');
  }

  // ---------------------------------------------------------------- knockdown
  function updateKnocked(force) {
    var now = Date.now();
    if (!force && now - lastKnockCheck < 400) return;
    lastKnockCheck = now;
    var knocked = 0;
    tracked.forEach(function (t) {
      if (t.knocked) { knocked++; return; }
      var dx = t.body.position.x - t.startX;
      var dy = t.body.position.y - t.startY;
      if (Math.sqrt(dx * dx + dy * dy) > KNOCK_DIST || Math.abs(t.body.angle) > 0.6) {
        t.knocked = true;
        knocked++;
      }
    });
    state.knocked = knocked;
    state.score = knocked * 10;
    checkChallenge();
  }

  // ---------------------------------------------------------------- explosion
  function explode(x, y) {
    flashes.push({ x: x, y: y, r: 10, maxR: EXPLODE_RADIUS, life: 1 });
    for (var i = 0; i < 26; i++) {
      var a = (i / 26) * Math.PI * 2 + Math.random() * 0.3;
      var sp = 4 + Math.random() * 10;
      particles.push({
        x: x, y: y,
        vx: Math.cos(a) * sp, vy: Math.sin(a) * sp,
        life: 1, size: 3 + Math.random() * 5,
        color: ['#ffcf5c', '#ff8a3d', '#e5534b', '#ffffff'][i % 4]
      });
    }
    var bodies = Composite.allBodies(engine.world);
    bodies.forEach(function (b) {
      if (b.isStatic) return;
      var d = Vector.magnitude(Vector.sub(b.position, { x: x, y: y }));
      if (d < EXPLODE_RADIUS && d > 1) {
        var dir = Vector.normalise(Vector.sub(b.position, { x: x, y: y }));
        var force = EXPLODE_POWER * (1 - d / EXPLODE_RADIUS) * b.mass;
        Body.applyForce(b, b.position, { x: dir.x * force, y: dir.y * force - force * 0.25 });
      }
    });
    updateKnocked(true);
  }

  // ---------------------------------------------------------------- selection
  function bodyAt(point) {
    var found = Query.point(Composite.allBodies(engine.world), point);
    for (var i = 0; i < found.length; i++) {
      if (!found[i].isStatic) return found[i];
    }
    return null;
  }

  function selectBody(body) {
    state.selected = body;
    if (body) setStatus('Selected a ' + (body.label || 'body') + ' — press Delete to remove it.');
  }

  function deleteBody(body) {
    if (!body || body.isStatic) return false;
    // Cut any ropes tied to this body first, so no rope dangles in the air.
    state.ropes.slice().forEach(function (rope) {
      var c = rope.constraint;
      if (c.bodyA === body || c.bodyB === body) removeRope(rope);
    });
    if (body === wreckingBall) {
      // Removing the wrecking ball also drops its rope.
      Composite.allConstraints(engine.world).forEach(function (c) {
        if (c.bodyB === body) Composite.remove(engine.world, c);
      });
      wreckingBall = null;
    }
    Composite.remove(engine.world, body);
    var i = spawnedBodies.indexOf(body);
    if (i !== -1) spawnedBodies.splice(i, 1);
    if (state.selected === body) state.selected = null;
    return true;
  }

  // ---------------------------------------------------------------- gravity
  function applyGravity() {
    var mag = state.gravityMag;
    var x = 0, y = 0;
    if (state.gravityDir === 'down') y = mag;
    else if (state.gravityDir === 'up') y = -mag;
    else if (state.gravityDir === 'left') x = -mag;
    else if (state.gravityDir === 'right') x = mag;
    engine.gravity.x = x;
    engine.gravity.y = y;
    var arrow = { down: '\u2193', up: '\u2191', left: '\u2190', right: '\u2192' }[state.gravityDir];
    $('statGravity').textContent = mag.toFixed(1) + ' ' + arrow;
    $('gravityValue').textContent = mag.toFixed(1);
    $('gravitySlider').value = String(mag);
    document.querySelectorAll('.dir-btn').forEach(function (b) { b.classList.remove('active'); });
    var dirBtn = { down: 'gravDown', up: 'gravUp', left: 'gravLeft', right: 'gravRight' }[state.gravityDir];
    if (mag > 0 && dirBtn) $(dirBtn).classList.add('active');
    $('gravZero').classList.toggle('active', mag === 0);
  }

  function setGravity(mag, dir) {
    if (typeof mag === 'number') {
      state.gravityMag = Math.max(0, Math.min(2, mag));
      if (state.gravityMag > 0) state.prevGravityMag = state.gravityMag;
    }
    if (dir) state.gravityDir = dir;
    applyGravity();
  }

  // ---------------------------------------------------------------- tools / UI
  var TOOL_LABELS = {
    select: 'Select tool: drag bodies with the mouse',
    box: 'Box tool: click the yard to place a box',
    ball: 'Ball tool: click the yard to place a ball',
    plank: 'Plank tool: click the yard to place a plank',
    wheel: 'Wheel tool: click the yard to place a wheel',
    explode: 'Bomb tool: click the yard to detonate',
    delete: 'Delete tool: click a body to remove it',
    rope: 'Rope tool: click a body (or empty space for a fixed point), then a second anchor to tie a rope. Click near a rope to cut it.',
    pin: 'Pin tool: click a body to freeze it in place — click it again to unpin.'
  };

  function setStatus(msg) { $('stageStatus').textContent = msg; }

  function syncMouseConstraint() {
    // MouseConstraint is a composite; check membership via its constraint.
    var present = engine.world.constraints.indexOf(mouseConstraint.constraint) !== -1;
    if (state.tool === 'select' && !present) {
      Composite.add(engine.world, mouseConstraint);
    } else if (state.tool !== 'select' && present) {
      Composite.remove(engine.world, mouseConstraint);
    }
  }

  function setTool(tool) {
    state.tool = tool;
    if (tool !== 'rope') state.ropePending = null;
    document.querySelectorAll('[data-tool]').forEach(function (btn) {
      btn.classList.toggle('active', btn.getAttribute('data-tool') === tool);
    });
    syncMouseConstraint();
    setStatus(TOOL_LABELS[tool] || TOOL_LABELS.select);
    if (tool !== 'select') state.selected = null;
  }

  function setPaused(paused) {
    state.paused = paused;
    runner.enabled = !paused;
    $('btnPause').innerHTML = paused ? '&#9654; Resume' : '&#10074;&#10074; Pause';
    setStatus(paused ? 'Paused — press Space or Resume to continue.' : 'Running.');
  }

  // Toolbar buttons.
  document.querySelectorAll('[data-tool]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var tool = btn.getAttribute('data-tool');
      setTool(state.tool === tool ? 'select' : tool);
    });
  });

  $('btnPause').addEventListener('click', function () { setPaused(!state.paused); });
  $('btnReset').addEventListener('click', resetScene);
  $('btnClear').addEventListener('click', clearSpawned);

  $('gravitySlider').addEventListener('input', function (e) {
    setGravity(parseFloat(e.target.value), state.gravityDir);
  });
  $('gravUp').addEventListener('click', function () { setGravity(state.gravityMag || state.prevGravityMag, 'up'); });
  $('gravDown').addEventListener('click', function () { setGravity(state.gravityMag || state.prevGravityMag, 'down'); });
  $('gravLeft').addEventListener('click', function () { setGravity(state.gravityMag || state.prevGravityMag, 'left'); });
  $('gravRight').addEventListener('click', function () { setGravity(state.gravityMag || state.prevGravityMag, 'right'); });
  $('gravZero').addEventListener('click', function () {
    if (state.gravityMag === 0) setGravity(state.prevGravityMag, state.gravityDir);
    else setGravity(0, state.gravityDir);
  });

  // Challenge picker + end button + banner close.
  document.querySelectorAll('[data-challenge]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var id = btn.getAttribute('data-challenge');
      if (state.challenge && state.challenge.id === id) endChallenge(true);
      else startChallenge(id);
    });
  });
  $('btnEndChallenge').addEventListener('click', function () { endChallenge(true); });
  $('challengeBannerClose').addEventListener('click', hideChallengeBanner);

  // Scene picker.
  document.querySelectorAll('[data-scene]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      loadScene(btn.getAttribute('data-scene'));
    });
  });

  // Rope + pin tools live in the same data-tool system as the build tools,
  // so their buttons are wired by the generic [data-tool] handler above.
  $('btnClearRopes').addEventListener('click', clearRopes);

  // Catapult controls.
  $('catAngle').addEventListener('input', function (e) {
    setCatapultAngle(parseInt(e.target.value, 10));
  });
  $('catPower').addEventListener('input', function (e) {
    setCatapultPower(parseInt(e.target.value, 10));
  });
  $('btnFire').addEventListener('click', fireCatapult);

  // Wind controls.
  $('windSlider').addEventListener('input', function (e) {
    setWind(parseInt(e.target.value, 10) / 10);
  });
  document.querySelectorAll('.wind-btn').forEach(function (btn) {
    btn.addEventListener('click', function () {
      setWind(parseFloat(btn.getAttribute('data-wind')));
    });
  });
  $('btnCalm').addEventListener('click', function () { setWind(0); });

  // Canvas clicks: place / explode / delete / select, depending on the tool.
  canvas.addEventListener('mousedown', function (e) {
    var p = canvasPoint(e);
    if (state.tool === 'rope') {
      handleRopeClick(p);
    } else if (state.tool === 'pin') {
      handlePinClick(p);
    } else if (state.tool === 'box' || state.tool === 'ball' ||
        state.tool === 'plank' || state.tool === 'wheel') {
      spawnBody(state.tool, p.x, p.y);
    } else if (state.tool === 'explode') {
      explode(p.x, p.y);
      setStatus('Boom! Bodies within ' + EXPLODE_RADIUS + ' px were blasted away.');
    } else if (state.tool === 'delete') {
      var victim = bodyAt(p);
      if (victim) {
        deleteBody(victim);
        setStatus('Body removed.');
      } else {
        setStatus('Nothing there to delete — static walls and supports stay put.');
      }
    } else {
      selectBody(bodyAt(p));
    }
  });

  // Keyboard shortcuts.
  document.addEventListener('keydown', function (e) {
    if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
    var k = e.key.toLowerCase();
    if (k === 'b') setTool('box');
    else if (k === 'c') setTool('ball');
    else if (k === 'p') setTool('plank');
    else if (k === 'w') setTool('wheel');
    else if (k === 'e') setTool('explode');
    else if (k === 'o') setTool('rope');
    else if (k === 'n') setTool('pin');
    else if (k === 'f') fireCatapult();
    else if (k === ' ') { e.preventDefault(); setPaused(!state.paused); }
    else if (k === 'r') resetScene();
    else if (k === 'escape') setTool('select');
    else if (k === 'delete' || k === 'backspace') {
      if (state.selected) {
        deleteBody(state.selected);
        setStatus('Selected body removed.');
      }
    }
  });

  // ---------------------------------------------------------------- challenges
  // Three scored challenges. Each one loads its scene and counts only the
  // blocks that match its filter label, so "Break the Bridge" really is
  // about the bridge planks. Finishing the target earns 3 stars and a
  // 50-point bonus; ending early scores stars by progress instead.
  var CHALLENGES = {
    tower: {
      name: 'Topple the Tower',
      scene: 'default',
      filter: 'tower-block',
      target: 10,
      hint: 'Knock 10 tower blocks off their spots. Wrecking ball, bombs, anything goes.'
    },
    bridge: {
      name: 'Break the Bridge',
      scene: 'default',
      filter: 'bridge-plank',
      target: 4,
      hint: 'Knock 4 of the 5 bridge planks down. Drop something heavy on the deck.'
    },
    domino: {
      name: 'Domino Run',
      scene: 'dominoes',
      filter: 'domino',
      target: 10,
      hint: 'Topple 10 dominoes. Nudge the starter ball — or the first domino — and let the chain run.'
    }
  };

  function challengeCount() {
    if (!state.challenge) return 0;
    var n = 0;
    tracked.forEach(function (t) {
      if (!t.knocked) return;
      if (state.challenge.filter && t.body.label !== state.challenge.filter) return;
      n++;
    });
    return n;
  }

  function challengeStars(progress) {
    if (progress >= 1) return 3;
    if (progress >= 0.75) return 2;
    if (progress >= 0.5) return 1;
    return 0;
  }

  function startChallenge(id) {
    var def = CHALLENGES[id];
    if (!def) return;
    if (state.challenge) endChallenge(false);
    state.scene = def.scene;
    clearWorld();
    loadSceneBodies(def.scene);
    syncSceneButtons();
    state.challenge = {
      id: id,
      name: def.name,
      filter: def.filter,
      target: def.target,
      startedAt: Date.now(),
      done: false,
      stars: 0
    };
    updateChallengeUI();
    setStatus('Challenge: ' + def.name + ' — ' + def.hint);
    setTool('select');
  }

  function checkChallenge() {
    if (!state.challenge || state.challenge.done) return;
    var count = challengeCount();
    if (count >= state.challenge.target) {
      state.challenge.done = true;
      state.challenge.stars = 3;
      state.score += 50;
      if (!state.challengeBest[state.challenge.id] ||
          state.challengeBest[state.challenge.id] < 3) {
        state.challengeBest[state.challenge.id] = 3;
      }
      showChallengeBanner(
        'Challenge complete: ' + state.challenge.name + '!',
        'You knocked ' + count + ' of ' + state.challenge.target +
        ' — 3 stars, +50 bonus points. Total score: ' + state.score + '.'
      );
      setStatus('Challenge complete: ' + state.challenge.name + ' — 3 stars!');
    }
    updateChallengeUI();
  }

  function endChallenge(showBanner) {
    if (!state.challenge) return;
    var c = state.challenge;
    var count = challengeCount();
    var progress = c.target > 0 ? count / c.target : 0;
    var stars = challengeStars(progress);
    c.done = true;
    c.stars = stars;
    if (stars > (state.challengeBest[c.id] || 0)) state.challengeBest[c.id] = stars;
    state.challenge = null;
    updateChallengeUI();
    if (showBanner) {
      var starText = stars > 0
        ? 'You earned ' + stars + ' star' + (stars === 1 ? '' : 's') + '.'
        : 'No stars this time — the blocks barely moved.';
      showChallengeBanner(
        'Challenge over: ' + c.name,
        'You knocked ' + count + ' of ' + c.target + ' target blocks. ' + starText +
        ' Try again for 3 stars!'
      );
      setStatus('Challenge ended: ' + c.name + ' — ' + stars + ' star' + (stars === 1 ? '' : 's') + '.');
    }
  }

  function updateChallengeUI() {
    var progress = $('challengeProgress');
    var endBtn = $('btnEndChallenge');
    if (!progress || !endBtn) return;
    if (state.challenge) {
      var count = challengeCount();
      var c = state.challenge;
      progress.textContent = c.name + ': ' + count + ' / ' + c.target +
        '  (' + Math.round((count / c.target) * 100) + '%)';
      endBtn.disabled = false;
    } else {
      progress.textContent = 'Free play — pick a challenge to score stars.';
      endBtn.disabled = true;
    }
    document.querySelectorAll('[data-challenge]').forEach(function (b) {
      var id = b.getAttribute('data-challenge');
      var best = state.challengeBest[id] || 0;
      b.classList.toggle('active', !!state.challenge && state.challenge.id === id);
      var label = b.querySelector('.challenge-stars');
      if (label) label.textContent = best > 0 ? ' ' + '★'.repeat(best) + '☆'.repeat(3 - best) : '';
    });
  }

  function showChallengeBanner(title, text) {
    var banner = $('challengeBanner');
    if (!banner) return;
    $('challengeBannerTitle').textContent = title;
    $('challengeBannerText').textContent = text;
    banner.hidden = false;
  }

  function hideChallengeBanner() {
    var banner = $('challengeBanner');
    if (banner) banner.hidden = true;
  }

  // ---------------------------------------------------------------- ropes
  // The rope tool links two bodies, or one body to a fixed point in the air.
  // First click picks the anchor (a body, or empty space for a fixed point);
  // the second click finishes the rope. Clicking near an existing rope with
  // no rope in progress cuts that rope instead.
  var ROPE_CUT_DIST = 30;

  function ropeEndpoints(rope) {
    var c = rope.constraint;
    var a = c.bodyA ? c.bodyA.position : c.pointA;
    var b = c.bodyB ? c.bodyB.position : c.pointB;
    return { a: { x: a.x, y: a.y }, b: { x: b.x, y: b.y } };
  }

  function ropeNearPoint(rope, p) {
    var e = ropeEndpoints(rope);
    var dx = e.b.x - e.a.x, dy = e.b.y - e.a.y;
    var len2 = dx * dx + dy * dy;
    var t = len2 === 0 ? 0 : Math.max(0, Math.min(1,
      ((p.x - e.a.x) * dx + (p.y - e.a.y) * dy) / len2));
    var cx = e.a.x + t * dx, cy = e.a.y + t * dy;
    var ddx = p.x - cx, ddy = p.y - cy;
    return Math.sqrt(ddx * ddx + ddy * ddy) < ROPE_CUT_DIST;
  }

  function createRope(a, b) {
    var opts = { stiffness: 0.08, damping: 0.05, render: { visible: false } };
    if (a.body && b.body) {
      opts.bodyA = a.body;
      opts.bodyB = b.body;
      opts.length = Vector.magnitude(Vector.sub(a.body.position, b.body.position));
    } else if (a.body && b.point) {
      opts.pointA = b.point;
      opts.bodyB = a.body;
      opts.length = Vector.magnitude(Vector.sub(a.body.position, b.point));
    } else if (a.point && b.body) {
      opts.pointA = a.point;
      opts.bodyB = b.body;
      opts.length = Vector.magnitude(Vector.sub(b.body.position, a.point));
    } else {
      return null;
    }
    if (opts.length < 10) opts.length = 10;
    var constraint = Constraint.create(opts);
    Composite.add(engine.world, constraint);
    var rope = { constraint: constraint, label: 'rope' };
    state.ropes.push(rope);
    return rope;
  }

  function removeRope(rope) {
    Composite.remove(engine.world, rope.constraint);
    var i = state.ropes.indexOf(rope);
    if (i !== -1) state.ropes.splice(i, 1);
  }

  function clearRopes() {
    state.ropes.slice().forEach(removeRope);
    state.ropePending = null;
    setStatus('All ropes cut (' + state.ropes.length + ' left).');
  }

  function ropeLabel(anchor) {
    if (anchor.body) return anchor.body.label || 'body';
    return 'fixed point';
  }

  function handleRopeClick(p) {
    // No rope in progress: a click near a rope cuts it.
    if (!state.ropePending) {
      for (var i = 0; i < state.ropes.length; i++) {
        if (ropeNearPoint(state.ropes[i], p)) {
          removeRope(state.ropes[i]);
          setStatus('Rope cut. ' + state.ropes.length + ' rope' +
            (state.ropes.length === 1 ? '' : 's') + ' left.');
          return;
        }
      }
    }
    var body = bodyAtAny(p);
    var anchor = body ? { body: body } : { point: { x: p.x, y: p.y } };
    if (!state.ropePending) {
      state.ropePending = anchor;
      setStatus('Rope anchored to ' + ropeLabel(anchor) +
        ' — click a second body or point to finish the rope.');
      return;
    }
    var first = state.ropePending;
    state.ropePending = null;
    if (first.body && anchor.body && first.body === anchor.body) {
      setStatus('Same body twice — pick two different anchors for a rope.');
      return;
    }
    if (!first.body && !anchor.body) {
      // Two fixed points: just move the anchor to the new point.
      state.ropePending = anchor;
      setStatus('Rope anchor moved — click a body to finish the rope.');
      return;
    }
    var rope = createRope(first, anchor);
    if (rope) {
      setStatus('Rope tied: ' + ropeLabel(first) + ' ↔ ' + ropeLabel(anchor) +
        '. Click near a rope with the rope tool to cut it.');
    } else {
      setStatus('Could not tie that rope — try two different anchors.');
    }
  }

  // ---------------------------------------------------------------- pins
  // The pin tool freezes a body in place (Matter static) and paints it
  // purple; clicking it again unpins it and restores its colour.
  var SHELL_LABELS = ['ground', 'wall', 'ceiling', 'crane', 'support', 'fulcrum'];

  function bodyAtAny(point) {
    var found = Query.point(Composite.allBodies(engine.world), point);
    for (var i = 0; i < found.length; i++) {
      if (SHELL_LABELS.indexOf(found[i].label) === -1) return found[i];
    }
    return null;
  }

  function togglePin(body) {
    if (!body) return false;
    var i = state.pinned.indexOf(body);
    if (i !== -1) {
      // Unpin: back to a live body, original colour restored.
      Body.setStatic(body, false);
      if (body.plugin && body.plugin.pinnedFill) {
        body.render.fillStyle = body.plugin.pinnedFill;
      }
      state.pinned.splice(i, 1);
      setStatus('Unpinned a ' + (body.label || 'body') + ' — it moves again.');
      return true;
    }
    if (!body.plugin) body.plugin = {};
    body.plugin.pinnedFill = body.render.fillStyle;
    Body.setStatic(body, true);
    body.render.fillStyle = COLORS.pin;
    state.pinned.push(body);
    setStatus('Pinned a ' + (body.label || 'body') + ' in place — click it again to unpin.');
    return true;
  }

  function handlePinClick(p) {
    var body = bodyAtAny(p);
    if (!body) {
      setStatus('Nothing pinnable there — walls, crane and floor stay put.');
      return;
    }
    togglePin(body);
  }

  // ---------------------------------------------------------------- catapult
  // A fixed launcher at the left of the yard. Angle and power come from the
  // toolbar sliders; Fire spawns a heavy ball and throws it at the scene.
  var CATAPULT = { x: 110, y: 700, pivotY: 716, armLen: 78 };

  function setCatapultAngle(deg) {
    state.catapultAngle = Math.max(15, Math.min(75, deg));
    $('catAngle').value = String(state.catapultAngle);
    $('catAngleValue').textContent = String(state.catapultAngle) + '°';
  }

  function setCatapultPower(power) {
    state.catapultPower = Math.max(5, Math.min(30, power));
    $('catPower').value = String(state.catapultPower);
    $('catPowerValue').textContent = String(state.catapultPower);
  }

  function fireCatapult() {
    var rad = state.catapultAngle * Math.PI / 180;
    var ball = Bodies.circle(CATAPULT.x, CATAPULT.y, 26, {
      density: 0.03, restitution: 0.4,
      render: { fillStyle: COLORS.catapultBall }
    });
    ball.label = 'catapult-ball';
    Composite.add(engine.world, ball);
    spawnedBodies.push(ball);
    Body.setVelocity(ball, {
      x: Math.cos(rad) * state.catapultPower,
      y: -Math.sin(rad) * state.catapultPower
    });
    state.catapultShots++;
    // Muzzle flash: a few bright particles at the launcher mouth.
    for (var i = 0; i < 10; i++) {
      particles.push({
        x: CATAPULT.x + 20, y: CATAPULT.y - 10,
        vx: Math.cos(rad) * (2 + Math.random() * 4),
        vy: -Math.sin(rad) * (2 + Math.random() * 4),
        life: 1, size: 3 + Math.random() * 4, color: '#ffcf5c'
      });
    }
    updateKnocked(true);
    setStatus('Catapult fired! Shot #' + state.catapultShots +
      ' at ' + state.catapultAngle + '°, power ' + state.catapultPower + '.');
    return ball;
  }

  // ---------------------------------------------------------------- wind
  // A steady horizontal wind. Applied every physics tick as a force scaled
  // by each body's mass, so every loose body gets the same sideways push —
  // stacked blocks barely notice it, while free balls and planks drift.
  // The toolbar slider sets it from -1 (full left) to 1 (full right);
  // the canvas draws the gusts.
  var WIND_FORCE = 0.00008;

  function setWind(value) {
    state.wind = Math.max(-1, Math.min(1, value));
    $('windSlider').value = String(Math.round(state.wind * 10));
    $('windValue').textContent = (state.wind >= 0 ? '+' : '') + state.wind.toFixed(1);
    $('statWind').textContent = (state.wind >= 0 ? '+' : '') + state.wind.toFixed(1);
    var dir = state.wind === 0 ? 'calm' : (state.wind > 0 ? 'blowing right →' : 'blowing left ←');
    $('windDir').textContent = dir;
    document.querySelectorAll('.wind-btn').forEach(function (b) {
      b.classList.toggle('active', parseFloat(b.getAttribute('data-wind')) === state.wind);
    });
  }

  Events.on(engine, 'beforeUpdate', function () {
    if (state.wind === 0 || state.paused) return;
    var bodies = Composite.allBodies(engine.world);
    for (var i = 0; i < bodies.length; i++) {
      var b = bodies[i];
      if (b.isStatic) continue;
      Body.applyForce(b, b.position, { x: state.wind * WIND_FORCE * b.mass, y: 0 });
    }
  });

  // ---------------------------------------------------------------- effects
  Events.on(render, 'afterRender', function () {
    var ctx = render.context;
    // Rope from the crane anchor to the wrecking ball.
    if (wreckingBall) {
      ctx.strokeStyle = '#c9ced6';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(craneAnchor.x, craneAnchor.y);
      ctx.lineTo(wreckingBall.position.x, wreckingBall.position.y);
      ctx.stroke();
    }
    // Player-tied ropes, drawn as sagging-ish straight lines with knots.
    state.ropes.forEach(function (rope) {
      var e = ropeEndpoints(rope);
      ctx.strokeStyle = COLORS.rope;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(e.a.x, e.a.y);
      ctx.lineTo(e.b.x, e.b.y);
      ctx.stroke();
      ctx.fillStyle = COLORS.rope;
      ctx.beginPath(); ctx.arc(e.a.x, e.a.y, 5, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.arc(e.b.x, e.b.y, 5, 0, Math.PI * 2); ctx.fill();
    });
    // Rope-aiming guide: a dashed line from the pending anchor to the mouse.
    if (state.ropePending) {
      var start = state.ropePending.body
        ? state.ropePending.body.position
        : state.ropePending.point;
      ctx.save();
      ctx.setLineDash([6, 6]);
      ctx.strokeStyle = COLORS.rope;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(start.x, start.y);
      ctx.lineTo(mouse.position.x, mouse.position.y);
      ctx.stroke();
      ctx.restore();
      ctx.fillStyle = COLORS.rope;
      ctx.beginPath(); ctx.arc(start.x, start.y, 6, 0, Math.PI * 2); ctx.fill();
    }
    // Pinned bodies get a dashed purple outline so they read as frozen.
    state.pinned.forEach(function (b) {
      ctx.save();
      ctx.translate(b.position.x, b.position.y);
      ctx.rotate(b.angle);
      ctx.setLineDash([8, 5]);
      ctx.strokeStyle = COLORS.pin;
      ctx.lineWidth = 3;
      var pb = b.bounds;
      var pw = pb.max.x - pb.min.x;
      var ph = pb.max.y - pb.min.y;
      ctx.strokeRect(-pw / 2 - 5, -ph / 2 - 5, pw + 10, ph + 10);
      ctx.restore();
    });
    // Catapult at the left of the yard: wooden base + arm at the set angle.
    (function drawCatapult() {
      var rad = state.catapultAngle * Math.PI / 180;
      ctx.save();
      ctx.translate(CATAPULT.x, CATAPULT.pivotY);
      // Base: a low trapezoid frame.
      ctx.fillStyle = COLORS.catapult;
      ctx.beginPath();
      ctx.moveTo(-34, 0);
      ctx.lineTo(34, 0);
      ctx.lineTo(22, -26);
      ctx.lineTo(-22, -26);
      ctx.closePath();
      ctx.fill();
      // Arm: from the pivot, up at the launch angle, with a cup at the end.
      ctx.strokeStyle = '#a87c3f';
      ctx.lineWidth = 8;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(Math.cos(rad) * CATAPULT.armLen, -Math.sin(rad) * CATAPULT.armLen);
      ctx.stroke();
      ctx.fillStyle = '#a87c3f';
      ctx.beginPath();
      ctx.arc(Math.cos(rad) * CATAPULT.armLen, -Math.sin(rad) * CATAPULT.armLen, 10, 0, Math.PI * 2);
      ctx.fill();
      // Pivot bolt.
      ctx.fillStyle = '#d7dee8';
      ctx.beginPath();
      ctx.arc(0, 0, 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    })();
    // Wind gusts: chevrons drifting across the top of the yard.
    if (state.wind !== 0) {
      var dirSign = state.wind > 0 ? 1 : -1;
      var strength = Math.abs(state.wind);
      ctx.save();
      ctx.globalAlpha = 0.25 + 0.55 * strength;
      ctx.strokeStyle = '#9fd8ff';
      ctx.lineWidth = 3;
      ctx.lineCap = 'round';
      for (var wi = 0; wi < 6; wi++) {
        // Drift the chevrons sideways with time so the wind looks alive.
        var drift = ((performance.now() / 30) * dirSign) % 180;
        if (drift < 0) drift += 180;
        var wx = 120 + wi * 180 + drift - 90;
        if (wx < 20) wx += 1080;
        if (wx > 1260) wx -= 1080;
        var wy = 110 + (wi % 3) * 46;
        ctx.beginPath();
        ctx.moveTo(wx - 14 * dirSign, wy - 8);
        ctx.lineTo(wx, wy);
        ctx.lineTo(wx - 14 * dirSign, wy + 8);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(wx - 26 * dirSign, wy - 8);
        ctx.lineTo(wx - 12 * dirSign, wy);
        ctx.lineTo(wx - 26 * dirSign, wy + 8);
        ctx.stroke();
      }
      ctx.restore();
    }
    // Selected-body outline.
    if (state.selected) {
      var b = state.selected;
      ctx.save();
      ctx.translate(b.position.x, b.position.y);
      ctx.rotate(b.angle);
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 3;
      var bounds = b.bounds;
      var w = bounds.max.x - bounds.min.x;
      var h = bounds.max.y - bounds.min.y;
      ctx.strokeRect(-w / 2 - 4, -h / 2 - 4, w + 8, h + 8);
      ctx.restore();
    }
    // Explosion particles.
    particles = particles.filter(function (pt) { return pt.life > 0; });
    particles.forEach(function (pt) {
      pt.x += pt.vx; pt.y += pt.vy; pt.vy += 0.25; pt.life -= 0.03;
      ctx.globalAlpha = Math.max(0, pt.life);
      ctx.fillStyle = pt.color;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, pt.size, 0, Math.PI * 2);
      ctx.fill();
    });
    ctx.globalAlpha = 1;
    // Explosion flash rings.
    flashes = flashes.filter(function (f) { return f.life > 0; });
    flashes.forEach(function (f) {
      f.r += (f.maxR - f.r) * 0.18;
      f.life -= 0.05;
      ctx.globalAlpha = Math.max(0, f.life) * 0.8;
      ctx.strokeStyle = '#ffcf5c';
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = Math.max(0, f.life) * 0.25;
      ctx.fillStyle = '#ffcf5c';
      ctx.beginPath();
      ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
      ctx.fill();
    });
    ctx.globalAlpha = 1;
  });

  // ---------------------------------------------------------------- HUD
  var frames = 0, lastFpsTime = performance.now(), fps = 60;
  function hudLoop() {
    frames++;
    var now = performance.now();
    if (now - lastFpsTime >= 500) {
      fps = Math.round(frames * 1000 / (now - lastFpsTime));
      frames = 0;
      lastFpsTime = now;
    }
    updateKnocked(false);
    $('statScore').textContent = String(state.score);
    $('statKnocked').textContent = state.knocked + ' / ' + tracked.length;
    $('statBodies').textContent = String(Composite.allBodies(engine.world).length);
    $('statFps').textContent = String(fps);
    requestAnimationFrame(hudLoop);
  }

  // ---------------------------------------------------------------- boot
  buildScene();
  setTool('select');
  applyGravity();
  setWind(0);
  setCatapultAngle(35);
  setCatapultPower(18);
  syncSceneButtons();
  updateChallengeUI();
  syncMouseConstraint();
  hudLoop();

  // Debug / automation hooks (harmless in normal play).
  window.__game = {
    state: state,
    spawn: spawnBody,
    explode: explode,
    reset: resetScene,
    clear: clearSpawned,
    setPaused: setPaused,
    setTool: setTool,
    setGravity: setGravity,
    selectAt: function (x, y) { selectBody(bodyAt({ x: x, y: y })); },
    deleteSelected: function () { if (state.selected) deleteBody(state.selected); },
    bodyCount: function () { return Composite.allBodies(engine.world).length; },
    knocked: function () { updateKnocked(true); return state.knocked; },
    wreckingBall: function () { return wreckingBall; },
    mousePos: function () { return { x: mouse.position.x, y: mouse.position.y, button: mouse.button }; },
    dragBody: function () { return mouseConstraint.body; },
    mouseConstraintInWorld: function () {
      return engine.world.constraints.indexOf(mouseConstraint.constraint) !== -1;
    },
    // New-feature hooks: ropes, pins, catapult, wind, challenges, scenes.
    spawnedLast: function () {
      var b = spawnedBodies[spawnedBodies.length - 1];
      return b ? { x: b.position.x, y: b.position.y } : null;
    },
    ropeBetween: function (x1, y1, x2, y2) {
      var a = bodyAtAny({ x: x1, y: y1 });
      var b = bodyAtAny({ x: x2, y: y2 });
      var first = a ? { body: a } : { point: { x: x1, y: y1 } };
      var second = b ? { body: b } : { point: { x: x2, y: y2 } };
      var rope = createRope(first, second);
      return rope ? state.ropes.length : -1;
    },
    ropeCount: function () { return state.ropes.length; },
    cutRopeAt: function (x, y) {
      for (var i = 0; i < state.ropes.length; i++) {
        if (ropeNearPoint(state.ropes[i], { x: x, y: y })) {
          removeRope(state.ropes[i]);
          return state.ropes.length;
        }
      }
      return -1;
    },
    pinAt: function (x, y) {
      var body = bodyAtAny({ x: x, y: y });
      if (!body) return -1;
      togglePin(body);
      return state.pinned.length;
    },
    pinnedCount: function () { return state.pinned.length; },
    isPinnedAt: function (x, y) {
      var body = bodyAtAny({ x: x, y: y });
      return !!body && state.pinned.indexOf(body) !== -1;
    },
    fireCatapult: fireCatapult,
    setCatapultAngle: setCatapultAngle,
    setCatapultPower: setCatapultPower,
    setWind: setWind,
    wind: function () { return state.wind; },
    loadScene: loadScene,
    scene: function () { return state.scene; },
    startChallenge: startChallenge,
    endChallenge: function () { endChallenge(true); },
    challenge: function () {
      return state.challenge ? {
        id: state.challenge.id,
        count: challengeCount(),
        target: state.challenge.target,
        done: state.challenge.done,
        stars: state.challenge.stars
      } : null;
    },
    challengeBest: function () { return state.challengeBest; },
    trackedCount: function () { return tracked.length; }
  };
})();
