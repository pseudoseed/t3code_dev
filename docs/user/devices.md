# Devices

Stream and interact with live iOS Simulators, Android Emulators, and physical Android devices right beside a thread, and let agents inspect and drive them via `device_*` tools and the `agent-device` CLI.

## Open a device

Open the right panel in a project thread and choose **Device** (first-time setup starts the device hub, checks iOS/Android tools, and asks whether agents may control devices).

- Start a stopped device or attach to a running one; open additional devices via **+ → Device**.
- Click, drag, and type directly on the live screen; use the toolbar for Home, Back, Recents, rotate, power off, **3D view** (and fold/unfold on foldables), **Tools**, or **Float device over chat**.
- **Tools drawer**: Inspect the foreground app, toggle dark mode, text size, accessibility overlays, mock location, app permissions, iOS VoiceOver / test push notifications, and Android orientation / network toggles.
- Closing a tab stops streaming without powering off the device. Turn off **Settings → Devices → Use devices** to stop helper processes.

## Host prerequisites

Devices run on the environment's server machine (or an SSH/Simlock device host):

- **iOS Simulators**: macOS with Xcode.
- **Android Emulators**: Android SDK Platform-Tools, Android Emulator, Command-line Tools (latest), an AVD created in Android Studio, and `ffmpeg` with `libx264` on `PATH` (or `SERVE_EMU_FFMPEG`). Set `ANDROID_HOME` for custom SDK paths.
- **Physical Android devices**: SDK Platform-Tools only (no `ffmpeg`). Enable **USB debugging** (and **USB debugging (Security settings)** on Xiaomi devices), or pair wirelessly via `adb pair <addr>:<pairing-port>` then `adb connect <addr>:<port>`.

Restart the environment server after installing SDK tools or changing `PATH` / `SERVE_EMU_FFMPEG`.

On macOS and Windows, T3 Code requests the host GPU for smoother Android emulator graphics. If the emulator fails to start or shows a black screen, set `EXPO_DEVICE_HUB_EMULATOR_EXTRA_ARGS="-gpu auto"` on the host to restore automatic selection. Restart the environment server (for SSH devices, turn device support off and on), then power off and restart any running emulator.

## Agents and devices

Enable **Settings → Devices → Agents can use devices** so agents can drive devices through `agent-device` (restart existing agent sessions after enabling). First iOS tap builds a small test runner once per server (~2 minutes).

When an agent opens a device, it floats over chat by default (disable **Settings → Browser → Auto-show floating preview** to open in the right panel instead). On mobile, tap the device button above the composer to watch and interact.

## Remote connections

Device video streams through the environment server (works over LAN, Tailscale, and Cloud Connect). Live video requires HTTPS or `localhost`—plain HTTP remote origins fall back to still images on iOS and disable video on Android (except Expo Simulators).

## SSH device hosts

Use simulators/emulators on another macOS or Linux machine (e.g., a Mac build host from Linux/Windows):

1. Open **Settings → Devices → Add source → Machine over SSH** and enter an SSH alias or `user@host` (uses the environment server's SSH config/keys; no password prompts).
2. Run **Test connection** to verify SSH, Node.js 22.12+, npm, and SDK tools (Android on SSH hosts requires full SDK tools + `ffmpeg` for emulators).
3. First listing installs pinned device helpers on the SSH host.

> Note: Remote simulators cannot reach `localhost` dev servers (like Metro) on your main host without port forwarding or a reachable network address.

## Simlock hosts

Connect to a [Simlock](https://incubator.callstack.com/simlock/) device pool (requires Simlock 0.9.0 or later with `capabilities.stream.enabled` and `capabilities.input.enabled`):

1. Enable **Settings → Devices → Use devices**.
2. Choose **Add source → Simlock pool** with an agent token (`simlock --gateway token create --role agent`) and an HTTPS gateway URL, such as one from Tailscale Serve (give each T3 server its own token; treat it like worker shell access). Agents' `agent-device` commands refuse to send the token over plain HTTP to another machine.
3. Closing a device with **Return device to the pool** releases the lease; simulators and emulators are wiped. Toolbar tools/rotation/screenshots are unavailable in the UI (agents can still invoke them via `device_open`).

### Enrolled phones and tablets

The enrolled phones and tablets that are ready on a connected, undrained worker appear in the list next to its simulators and emulators, marked **Physical**, one entry per model and OS version. Worker setup is covered in Simlock's [Use a real phone](https://incubator.callstack.com/simlock/docs/using-devices/agent-device#use-a-real-phone).

- A phone is not wiped when its lease ends. Simlock removes apps that weren't on the phone when it was enrolled, except App Store and TestFlight apps on an iPhone; settings, files, accounts, keychain items, and the data of every other app stay for whoever leases it next.
- A leased phone has no stop button in the device list. Open it and choose **Return device to the pool**.
- An iPhone's screen needs iOS 27 or later and a worker on Xcode 27 or later, and it takes no clicks or typing from the panel. Agents can still drive it.

## USB phones (alpha)

Show an iPhone or iPad plugged into the server's machine in the Device panel, tap and type on it from there, and let agents use it.

1. On the machine with the phone, install the two tools it needs: `uv tool install pymobiledevice3==11.77.5` and `ffmpeg` with the libx264 encoder. The phone needs iOS 27 or later, Developer Mode on, and to have trusted the machine.
2. Enable **Settings → Labs → USB phones (alpha)** and **Settings → Devices → Use devices**. The phone appears in the Device panel under **USB phones**, marked **Physical**.
3. Start it. The panel plays its screen, and takes no taps yet.
4. Open the panel's **⋯** menu. Under **This phone allows**, turn on **My taps and typing** to use it yourself, and **Agents** to let agents use it. Both are off for every phone until you turn them on, and each phone has its own switches. The mobile app has the same switches, limits and activity in the device screen's **⋯** menu, once an agent has opened the phone in a thread.

What to expect:

- **Your touch wins.** While you tap, and for two seconds after, agents are refused.
- **Turning Agents off stops them at once**, even in the middle of a run.
- **Agents get 30 minutes** on a phone, counted from when you turn **Agents** on. When the time is up, the **Agents** switch turns itself off; turn it on again to give them another 30 minutes. Closing and reopening the phone, or restarting PseudoCode, does not add time. Change the number under **⋯ → Agent limits**; 0 means no limit.
- **You can limit agents to certain apps.** Under **⋯ → Agent limits**, list app IDs, one per line (for example `com.apple.calculator`). While any other app is in front, agents get no picture and cannot tap. With a list, agents also cannot open the app switcher or Siri, or start a touch at the top or bottom edge of the screen. A notification banner that appears over an allowed app is still in the agent's picture. This needs the helper app below.
- **Agents see a half-size picture** and act through `device_steps`, which runs a few taps at the phone's speed and stops at the first one that changes nothing.
- **Agents can read an app's screen as text.** When an agent opens an app by its ID, PseudoCode installs a small helper app on the phone that reads the names of the buttons and fields, so the agent can tap "Sign In" by name instead of guessing a position. The helper needs Xcode on the server's machine with an Apple developer account signed in. While **Settings → Developer → Enable UI Automation** is off on the phone, the phone asks for its passcode to allow UI automation, the first time and again from time to time. Turn that switch on to stop it asking, or enter the passcode on the phone when it asks. Until then, an agent's step that opens an app waits about 90 seconds and then fails, telling the agent why. Stopping the phone, or the server, stops the helper. It shows on the phone as two apps, AgentDeviceRunner and AgentDeviceRunnerUITests-Runner; delete them like any other app to remove it.
- **Recent activity** in the **⋯** menu lists the latest things you and agents did on the phone, and what was refused. Typing is counted, never recorded.
- **Builds and tests use Apple's tools.** An agent installs a build with `xcrun devicectl device install app` and runs Xcode tests with `xcodebuild test` from its own shell. The switches above do not cover those two commands; they cover looking at the screen and acting on it.
- **Stop showing this phone** ends the video. It never turns the phone off. If the video ends on its own, as when the phone is unplugged, its tab goes back to the device list; start the phone again from there.
- **Anyone you have paired with this server can watch an open phone's screen**, like any other device. Only those who may operate devices can read its recent activity or send it input.
- The phone has to stay unlocked. PseudoCode does not type your passcode.
- Rotating the device from the panel is not available for a phone. Android phones on USB are listed under **This machine**, as before.

## Device tool updates

The T3 server manages device hub and `agent-device` versions automatically on itself and SSH hosts. Check versions in **Settings → Devices → Check versions**; update the remote T3 server to receive newer device tools.
