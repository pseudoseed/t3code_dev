# PseudoCode widgets and Live Activities

Add the PseudoCode widget from the iOS widget gallery, then open the app and
connect to an environment to populate it. Small and rectangular Lock Screen
widgets focus on the highest-priority thread (including its summary, error line,
or linked PR); the medium Home Screen widget shows up to two individually
tappable threads. Requests for input or approval appear first, followed by
working threads and recent results. Widgets inherit your active PseudoCode
appearance and theme palette.

The widget saves activity received by the app, including direct server
connections without a Cloud Connect account. It shows an empty-state message before
the first sync. Opening the app and reconnecting refreshes the saved snapshot.
With **Apple notifications from my servers** enabled and server setup complete,
the widget also receives background snapshot updates (at most once every 5
minutes for routine updates, and immediately on alerts or phase changes). iOS
controls when the widget redraws; open the app to refresh when needed.

Add **PseudoCode Overview** from the widget gallery (available on the Home
Screen in Small, Medium, Large, and Extra Large sizes, plus the Lock Screen
rectangular slot). Touch and hold the widget, choose **Edit Widget**, and pick a
view. You can add multiple copies.

- **Overview** combines active work, live agent and subagent counts, threads
  waiting on you, and machine load (CPU, RAM, and disk bars with pressure
  warnings and culprit thread links) into one view. When no threads need action,
  it surfaces connected server vitals instead of idle placeholder rows. The
  extra-large iPad widget pairs machine health and the top thread beside
  additional hosts and recent threads.
- **Machine health** shows CPU, RAM, and disk progress bars for connected
  servers (Macs and remote hosts), marks high load or overload pressure, and
  deep-links directly into the heaviest thread when an agent triggers pressure.
- **Active now** shows only running and waiting threads, with live agent and
  subagent counts plus approval, question, and active-project totals on larger
  sizes.
- **Recent threads** shows your newest threads by activity with message previews
  and relative timestamps.
- **Ready to review** shows finished or failed runs you have not opened since
  they ended.

Tap any row to open its thread directly. Small and Lock Screen widgets open the
thread they display, or the app's thread list when idle. Delayed active counts
are marked **Last known**.

The Overview and Activity widgets can include AI progress summaries when the
host has an enabled, signed-in Claude provider. Summaries use Haiku through that
connection and consume provider usage. They refresh as work changes, with a rate
limit; approval, input, and completion labels come directly from the thread
status and do not wait for a summary. If a summary is unavailable, a factual
status or recent message excerpt appears.

The **Subscription Usage** widget shows remaining Codex and Claude quota bars.
After 15 minutes without a refresh, bars remain visible in a dimmed state with a
refresh cue until the next sync or until a window's reset time passes.

Live Activities on the Lock Screen and Dynamic Island are a separate feature.
Enable them through Cloud Connect, or under **Apple notifications from my
servers** after configuring your server. Choose between three modes under
Settings -> Notifications:

- **Off** disables Live Activities and dismisses any existing card.
- **Active runs** (default) shows a card only while an agent is actively running
  and ends it as soon as the run finishes or pauses for input.
- **Active and waiting** keeps the card up while a thread waits on approval or
  input (for up to 30 minutes) in addition to active runs.

Open the app while work is active to create a card. It shows a live elapsed
timer while running, the latest progress summary or linked PR badge, and ends
automatically when work finishes. Ended cards clear automatically and are also
cleaned up whenever the app returns to the foreground or a server disconnects.
Each card puts an approval or question first and opens that thread when tapped.
Hold the Dynamic Island to open a second active thread when more than one is
running.
