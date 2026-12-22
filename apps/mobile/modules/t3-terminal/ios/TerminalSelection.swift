import GhosttyVt
import UIKit

/// The terminal owns the selection and moves it with its text, so output never displaces it.
/// Points are in the viewport's coordinates; ones outside the grid clamp to its nearest cell.
extension VTTerminalViewport {
  enum SelectionEnd {
    case start
    case end
  }

  var hasSelection: Bool { selection != nil }

  /// Starts a selection. A timed press counts clicks (cell, then word, then line); an untimed
  /// one selects the word under it.
  func beginSelection(at point: CGPoint, time: TimeInterval?) {
    applySelectionGesture(GHOSTTY_SELECTION_GESTURE_EVENT_TYPE_PRESS, at: point) { event in
      guard let time else {
        var behaviors = GhosttySelectionGestureBehaviors(
          single_click: GHOSTTY_SELECTION_GESTURE_BEHAVIOR_WORD,
          double_click: GHOSTTY_SELECTION_GESTURE_BEHAVIOR_WORD,
          triple_click: GHOSTTY_SELECTION_GESTURE_BEHAVIOR_WORD)
        ghostty_selection_gesture_event_set(event, GHOSTTY_SELECTION_GESTURE_EVENT_OPT_BEHAVIORS, &behaviors)
        return
      }
      var nanoseconds = UInt64(time * 1_000_000_000)
      var interval: UInt64 = 500_000_000
      var distance = Double(cellSize.width * gridScale)
      ghostty_selection_gesture_event_set(event, GHOSTTY_SELECTION_GESTURE_EVENT_OPT_TIME_NS, &nanoseconds)
      ghostty_selection_gesture_event_set(
        event, GHOSTTY_SELECTION_GESTURE_EVENT_OPT_REPEAT_INTERVAL_NS, &interval)
      ghostty_selection_gesture_event_set(
        event, GHOSTTY_SELECTION_GESTURE_EVENT_OPT_REPEAT_DISTANCE, &distance)
    }
  }

  func extendSelection(to point: CGPoint) {
    applySelectionGesture(GHOSTTY_SELECTION_GESTURE_EVENT_TYPE_DRAG, at: point) { event in
      var geometry = GhosttySelectionGestureGeometry(
        columns: UInt32(grid.width),
        cell_width: UInt32((cellSize.width * gridScale).rounded()),
        padding_left: 0,
        screen_height: UInt32((cellSize.height * gridScale).rounded()) * UInt32(grid.height))
      ghostty_selection_gesture_event_set(event, GHOSTTY_SELECTION_GESTURE_EVENT_OPT_GEOMETRY, &geometry)
    }
  }

  func endSelection(at point: CGPoint) {
    guard let terminal, let selectionGesture, var ref = gridRef(at: point) else { return }
    withSelectionEvent(GHOSTTY_SELECTION_GESTURE_EVENT_TYPE_RELEASE) { event in
      ghostty_selection_gesture_event_set(event, GHOSTTY_SELECTION_GESTURE_EVENT_OPT_REF, &ref)
      ghostty_selection_gesture_event(selectionGesture, terminal, event, nil)
    }
  }

  /// Makes one end the moving end for `moveSelectionEnd`, leaving the other fixed.
  func grabSelectionEnd(_ end: SelectionEnd) {
    guard let terminal, var current = selection else { return }
    var ordered = GhosttySelection()
    let order = end == .end ? GHOSTTY_SELECTION_ORDER_FORWARD : GHOSTTY_SELECTION_ORDER_REVERSE
    guard ghostty_terminal_selection_ordered(terminal, &current, order, &ordered) == GHOSTTY_SUCCESS else { return }
    setSelection(ordered)
  }

  func moveSelectionEnd(to point: CGPoint) {
    guard var moved = selection, let ref = gridRef(at: point) else { return }
    moved.end = ref
    setSelection(moved)
  }

  func selectAll() {
    guard let terminal else { return }
    var all = GhosttySelection()
    setSelection(ghostty_terminal_select_all(terminal, &all) == GHOSTTY_SUCCESS ? all : nil)
  }

  func clearSelection() {
    guard hasSelection else { return }
    setSelection(nil)
  }

  func selectionContains(_ point: CGPoint) -> Bool {
    guard let terminal, var current = selection, let cell = gridPoint(at: point) else { return false }
    var contains = false
    return ghostty_terminal_selection_contains(terminal, &current, cell, &contains) == GHOSTTY_SUCCESS && contains
  }

  /// The selected text with soft-wrapped rows joined, as Android and web copy it.
  func selectionText() -> String? {
    guard let terminal, var current = selection else { return nil }
    var formatter: GhosttyFormatter?
    guard ghostty_formatter_terminal_new(nil, &formatter, terminal) == GHOSTTY_SUCCESS, let formatter else {
      return nil
    }
    defer { ghostty_formatter_free(formatter) }
    var unwrap = true
    var bytes: UnsafeMutablePointer<UInt8>?
    var length = 0
    guard ghostty_formatter_set(formatter, GHOSTTY_FORMATTER_OPT_SELECTION, &current) == GHOSTTY_SUCCESS,
      ghostty_formatter_set(formatter, GHOSTTY_FORMATTER_OPT_UNWRAP, &unwrap) == GHOSTTY_SUCCESS,
      ghostty_formatter_format_alloc(formatter, nil, &bytes, &length) == GHOSTTY_SUCCESS,
      let bytes
    else { return nil }
    defer { ghostty_free(nil, bytes, length) }
    return String(bytes: UnsafeBufferPointer(start: bytes, count: length), encoding: .utf8)
  }

  /// The cell at each end of the selection, or nil for an end scrolled out of view.
  func selectionEndCells() -> (start: CGRect?, end: CGRect?) {
    guard let terminal, var current = selection else { return (nil, nil) }
    var ordered = GhosttySelection()
    guard ghostty_terminal_selection_ordered(
      terminal, &current, GHOSTTY_SELECTION_ORDER_FORWARD, &ordered) == GHOSTTY_SUCCESS
    else { return (nil, nil) }
    return (cellRect(&ordered.start), cellRect(&ordered.end))
  }

  private var selection: GhosttySelection? {
    guard let terminal else { return nil }
    var current = GhosttySelection()
    return ghostty_terminal_get(terminal, GHOSTTY_TERMINAL_DATA_SELECTION, &current) == GHOSTTY_SUCCESS
      ? current : nil
  }

  private func setSelection(_ selection: GhosttySelection?) {
    guard let terminal else { return }
    if var selection {
      ghostty_terminal_set(terminal, GHOSTTY_TERMINAL_OPT_SELECTION, &selection)
    } else {
      ghostty_terminal_set(terminal, GHOSTTY_TERMINAL_OPT_SELECTION, nil)
    }
    contentDidChange()
  }

  private func applySelectionGesture(
    _ type: GhosttySelectionGestureEventType, at point: CGPoint,
    configure: (GhosttySelectionGestureEvent) -> Void
  ) {
    guard let terminal, let selectionGesture, var ref = gridRef(at: point) else { return }
    withSelectionEvent(type) { event in
      var position = GhosttySurfacePosition(x: Double(point.x * gridScale), y: Double(point.y * gridScale))
      ghostty_selection_gesture_event_set(event, GHOSTTY_SELECTION_GESTURE_EVENT_OPT_REF, &ref)
      ghostty_selection_gesture_event_set(event, GHOSTTY_SELECTION_GESTURE_EVENT_OPT_POSITION, &position)
      configure(event)
      var result = GhosttySelection()
      let selected = ghostty_selection_gesture_event(selectionGesture, terminal, event, &result) == GHOSTTY_SUCCESS
      setSelection(selected ? result : nil)
    }
  }

  private func withSelectionEvent(
    _ type: GhosttySelectionGestureEventType, _ body: (GhosttySelectionGestureEvent) -> Void
  ) {
    var event: GhosttySelectionGestureEvent?
    guard ghostty_selection_gesture_event_new(nil, &event, type) == GHOSTTY_SUCCESS, let event else { return }
    defer { ghostty_selection_gesture_event_free(event) }
    body(event)
  }

  private func gridPoint(at point: CGPoint) -> GhosttyPoint? {
    guard grid.width > 0, grid.height > 0 else { return nil }
    var cell = GhosttyPoint()
    cell.tag = GHOSTTY_POINT_TAG_VIEWPORT
    cell.value.coordinate = GhosttyPointCoordinate(
      x: UInt16(min(max(point.x / cellSize.width, 0), grid.width - 1)),
      y: UInt32(min(max(point.y / cellSize.height, 0), grid.height - 1)))
    return cell
  }

  private func gridRef(at point: CGPoint) -> GhosttyGridRef? {
    guard let terminal, let cell = gridPoint(at: point) else { return nil }
    var ref = GhosttyGridRef()
    return ghostty_terminal_grid_ref(terminal, cell, &ref) == GHOSTTY_SUCCESS ? ref : nil
  }

  private func cellRect(_ ref: inout GhosttyGridRef) -> CGRect? {
    var cell = GhosttyPointCoordinate()
    guard let terminal,
      ghostty_terminal_point_from_grid_ref(terminal, &ref, GHOSTTY_POINT_TAG_VIEWPORT, &cell) == GHOSTTY_SUCCESS,
      CGFloat(cell.y) < grid.height
    else { return nil }
    return CGRect(
      x: CGFloat(cell.x) * cellSize.width, y: CGFloat(cell.y) * cellSize.height,
      width: cellSize.width, height: cellSize.height)
  }
}
