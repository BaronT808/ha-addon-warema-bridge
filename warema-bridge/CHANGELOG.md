# Changelog

## 1.0.6

- **Fix:** The bridge no longer reports `online` if the USB stick did not confirm the WMS key or the channel.
  It tries the setup up to three times. If the confirmation is still missing, the bridge stays `offline` and
  restarts itself. Previously a missing confirmation counted as a successful start.

## 1.0.5

- **Fix:** Moving a blind to a percentage position no longer sends an invalid angle (`AN`) in the radio
  command. The bridge now uses the angle the blind last reported, or 0 if none is known.
- **Fix:** The reported slat angle is now published on `warema/<serial number>/tilt`. Previously this
  topic never received a value, so Home Assistant did not know the tilt of slatted blinds.
- **Fix:** A restart of Home Assistant no longer causes the warning `unknown blind status` or an unnecessary
  search for blinds. The bridge mistook the status message of Home Assistant for a command to a blind.

## 1.0.4

- **Fix:** The WMS key no longer appears in the log. Until now it was printed at log level `debug`, and at
  the normal level if the stick did not confirm the key. Only the search for the network parameters
  (PAN ID `FFFF`) still shows it, because that is its purpose.

## 1.0.3

- **Fix:** A command sent shortly after the start no longer crashes the bridge
  (`TypeError: log.W is not a function`). Errors in a single command are logged, the bridge keeps running.
- **Fix:** Blinds are shown as available only when the stick is ready and the search for blinds is finished.
- **New:** A command that arrives during the start is kept for up to 10 seconds and then carried out.
  Only the latest command per blind counts.
- **New:** If a blind did not answer the search at the start, the next command for it triggers a new search.
- **Fix:** Stopping one blind no longer deletes waiting commands of other blinds. Stop is now sent first.
- **Fix:** A tilt command is ignored while the position of the blind is still unknown. Previously an
  invalid radio command was sent.

## 1.0.2

- Updated building blocks: `serialport` 13 (USB stick), `mqtt` 5 (connection to Home Assistant),
  `winston` 3.17 (logging).
- New Home Assistant base image: Alpine 3.24 (3.21 no longer receives updates).
- No changes to how the bridge works – your settings stay as they are.

## 1.0.1

- **New:** Every option now has a name and a description in English and German (Configuration tab).
- **New:** README and documentation rewritten: identical structure in English and German, step-by-step
  installation including how to discover channel, PAN ID and key with the WMS hand-held transmitter,
  options table and troubleshooting.
- The harmless message `blindMoveToPos: ang undefined. Assuming 0.` is now logged as debug instead of
  error. It appears for every move command on blinds without slat tilt.

## 1.0.0

First release of the BaronT808 fork.

- **Fix:** The bridge now detects when the WMS USB stick disconnects (port closed) and restarts
  itself automatically. Previously it kept running with a dead connection and every command
  ended in `wmsRetry` / `wmsTimeout` until the app was restarted manually.
- **New:** Stick silence watchdog. If the stick sends nothing for `stick_silence_limit` seconds
  (default 300) although the bridge keeps polling, the bridge restarts. `0` disables it.
- **New:** Options `polling_interval`, `moving_interval`, `log_level` are available in the UI.
- Writing to a closed port no longer fails silently.
- The WMS key is no longer printed in the log.
- Modern app layout (`config.yaml`, `build.yaml`), current Home Assistant base image,
  s6-overlay v3, images built by GitHub Actions for `aarch64` and `amd64`.
- `serialport` updated to v12.
