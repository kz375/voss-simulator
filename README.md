# VOSS · VEX Override Simulation Studio

**Open it in the browser:** https://kz375.github.io/voss-simulator/ (rebuilt and published by GitHub Actions on every push to `main`, in 1–2 minutes)

VOSS runs a VEXcode V5 **Blocks** project block by block on a simulated robot, on the V5RC *Override* (2026–27) field, in 3D. It runs your real program: My Blocks, events and broadcasts, motors, the Drivetrain, sensors and console prints. There is nothing to install, and your project never leaves your browser.

## Using it with your robot

1. In VEXcode V5, save your project (**File → Save**, a `.v5blocks` file).
2. Open VOSS and drag the `.v5blocks` file onto the page (or **Setup → Import VEXcode → Choose .v5blocks**).
3. **Import VEXcode** lists anything the simulator can't run (it won't start until those are fixed) and anything it simplifies.
4. **Setup → Robot setup**: check the drive.
   - **With a VEXcode Drivetrain** (2-, 4- or more-motor, with or without an Inertial sensor), VOSS uses it as configured: wheel size, gear ratio, track width, cartridge and heading sensor.
   - **Without a Drivetrain**, pick which motors are left drive and right drive. VOSS guesses from the names (`LeftFront`, `LB`, `R1`…). Tick **Flip** for a motor that drives the robot backward when the program spins it forward.
   - Enter the robot's size and mass. Profiles are saved in this browser per robot (by device list), so later versions of the same program find them again. **Export profile** saves it to a file you can share with your team.
5. **Setup → Field setup**: set the start position (or click it on the top view), then press **Run**. Use **15 s match**, **60 s skills**, **Full run** or **Driver**.
6. Scrub the timeline to watch the run. Each step of your Autonomous route is listed, with its planned and simulated path.

A project with no Autonomous event (not written for competition) runs its **when started** stack as the route.

### What's simulated

| | |
|---|---|
| Drivetrain | drive / drive for / turn / turn for / turn to heading / turn to rotation, velocities, stopping, timeout, set heading and rotation, drive sensing. With a heading sensor, turns use VEXcode's turn loop (1° threshold). |
| Motors and motor groups | spin, spin for, spin to position, at voltage, stop, velocity, torque, timeout, position, sensing |
| Controller | its drive (tank or arcade) and button bindings from the VEXcode controller settings, button and axis events, keyboard, on-screen sticks or a gamepad |
| Sensors | Inertial, Distance and Optical (against the field), GPS, timer, battery |
| Pistons | Digital Out: their state shows in the inspector |
| Logic | events, broadcasts (and wait), My Blocks, variables, loops, wait until, math and text operators |
| Field | Override field with goals, loaders, walls and game pieces, collisions with physics, Match Loads |

Simplified: motors other than the drive (intakes, lifts, arms) and pistons run on their own timing, but they don't pick up or score game pieces; your robot still pushes pieces around. Rotation sensors, Vision and AI Vision, limit switches and other 3-wire inputs give fixed readings, and screen drawing and sounds are skipped. Import VEXcode lists every simplified block in your project. Lists (arrays) are not supported yet.

The built-in project is the **Override V36** robot, which VOSS was first built for. Its lift, intake, bumper switch and preload are modelled in detail, and some tools only work with it: PID lab, PID sweep, Test bench, Mechanism timing and Real robot (Auto Viewer telemetry).

## Tools

- **Time analysis**: where the 15 s go, and which neighbouring steps could run together.
- **Version compare**: run two projects with the same settings and overlay their paths.
- **Batch test**: many headless runs with small random changes (start position, battery, traction).
- **Replays**: save, reopen and export runs.
- **Driver practice**: drive the simulated robot with your program's driver code.

## Changes in 0.3.0

- Any robot: VEXcode Drivetrains, motor groups, pistons and separately wired drive motors. Robot setup has a wiring table, and a generic 3D robot is built from the profile's sizes.
- Many more blocks: Drivetrain, spin to position, wait until, while, stop project, change variable, boolean variables, random, more operators, controller and timer events, and inertial readings.
- The precheck now separates problems that stop a run from blocks the simulator only simplifies.
- Interface and README in English.

## Development

    npm ci
    npm run dev -- --port 4173 --strictPort

Open http://127.0.0.1:4173/. Needs Node.js 22.12 or 24+ and a browser with WebGL2. On a Mac you can also double-click **Start VOSS.command** (add `--dev` for hot reload).

    npm run check        # TypeScript
    npm test             # unit tests (includes full V36 runs and the generic-robot fixtures)
    npm run build
    npm run test:e2e     # browser tests (local Chrome)
    npm run package:web -- ../VOSS-web-v0.3.0.zip --offline-html ../VOSS-v0.3.0.html

Branches other than `main` are checked by **Branch checks** (tests only, nothing is published). Merging into `main` publishes the site.

### Code map

- `src/core/blocks.ts`: reads `.v5blocks` (devices, blocks, My Blocks), precheck, planned route
- `src/core/rig.ts`: the robot's wiring: Override robot or generic, Drivetrain, drive motors, controller
- `src/core/drivetrain.ts`: VEXcode Drivetrain behaviour on the simulated motors
- `src/core/runtime.ts`: runs the blocks (tasks, events, waits)
- `src/core/plant.ts`: motors, drive, sensors and physics (Rapier)
- `src/core/simulation.ts`: a run: options, frames, replay
- `src/app/`: interface (`useStudio.ts` state, `panels.tsx` dialogs); `src/ui/`: 3D field and robots, telemetry
- `tests/fixtures/`: small VEXcode projects for a Drivetrain robot and a robot with separate drive motors

Physics, mechanisms and collisions are approximations. Use the simulator to plan and check routes, then fine-tune distances and angles on the real robot. Measure the real start position and field setup.

The Override robot's data and history are in `src/data/v32.json`, [docs/REPORT.md](docs/REPORT.md) and [DEVELOPMENT_STATUS.md](DEVELOPMENT_STATUS.md) (Chinese).
