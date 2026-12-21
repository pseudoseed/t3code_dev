import UIKit

/// Scrolling, text selection and the edit menu for a terminal viewport, shared by both iOS clients.
final class TerminalInteraction: NSObject {
  var onProgramScroll: ((String) -> Void)?
  var onFocus: (() -> Void)?
  var onViewText: ((String) -> Void)?

  private static let programScrollRange: CGFloat = 200_000
  private static let programScrollStep: CGFloat = 18
  private static let autoscrollInterval: TimeInterval = 0.05
  private static let directTouches = [
    NSNumber(value: UITouch.TouchType.direct.rawValue), NSNumber(value: UITouch.TouchType.pencil.rawValue),
  ]

  private let viewport: VTTerminalViewport
  private let scrollView = UIScrollView()
  private let tapGesture = UITapGestureRecognizer()
  private let touchSelectGesture = UILongPressGestureRecognizer()
  private let pointerSelectGesture = UILongPressGestureRecognizer()
  private let startHandle = TerminalSelectionHandle(end: .start)
  private let endHandle = TerminalSelectionHandle(end: .end)
  private lazy var editMenu = UIEditMenuInteraction(delegate: self)

  private var isSyncingScroll = false
  private var programScroll = false
  private var programScrollOffset: CGFloat = 0
  private var programScrollPoint: CGPoint?
  private var landsAtBottom = false

  /// Handles belong to touch; a pointer selection is adjusted by dragging again.
  private var selectedByTouch = false
  private var pressedText: String?
  private var dragPoint: CGPoint?
  private var extendDrag: ((CGPoint) -> Void)?
  private var autoscrollTimer: Timer?
  // The pan's own translation leaves out the distance it took to recognize.
  private var handleTouchDown = CGPoint.zero
  private var handleOffset = CGSize.zero
  private var loupe: NSObject?

  init(viewport: VTTerminalViewport) {
    self.viewport = viewport
    super.init()

    scrollView.delegate = self
    scrollView.backgroundColor = .clear
    scrollView.bounces = false
    scrollView.scrollsToTop = false
    scrollView.showsHorizontalScrollIndicator = false
    scrollView.contentInsetAdjustmentBehavior = .never
    scrollView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    scrollView.frame = viewport.bounds
    // Trackpad and wheel scrolling still arrive; only click-drags are left to selection.
    scrollView.panGestureRecognizer.allowedTouchTypes = Self.directTouches
    viewport.addSubview(scrollView)

    startHandle.sibling = endHandle
    endHandle.sibling = startHandle
    for handle in [startHandle, endHandle] {
      handle.isHidden = true
      let pan = UIPanGestureRecognizer(target: self, action: #selector(handleSelectionHandlePan(_:)))
      pan.maximumNumberOfTouches = 1
      pan.delegate = self
      handle.addGestureRecognizer(pan)
      viewport.addSubview(handle)
    }

    tapGesture.addTarget(self, action: #selector(handleTap(_:)))
    tapGesture.allowedTouchTypes = Self.directTouches
    touchSelectGesture.addTarget(self, action: #selector(handleTouchSelect(_:)))
    touchSelectGesture.allowedTouchTypes = Self.directTouches
    pointerSelectGesture.addTarget(self, action: #selector(handlePointerSelect(_:)))
    pointerSelectGesture.allowedTouchTypes = [NSNumber(value: UITouch.TouchType.indirectPointer.rawValue)]
    pointerSelectGesture.minimumPressDuration = 0
    pointerSelectGesture.allowableMovement = .greatestFiniteMagnitude
    for gesture in [tapGesture, touchSelectGesture, pointerSelectGesture] {
      gesture.delegate = self
      viewport.addGestureRecognizer(gesture)
    }
    tapGesture.require(toFail: touchSelectGesture)

    viewport.addInteraction(editMenu)
    viewport.addInteraction(UIPointerInteraction(delegate: self))
    viewport.onLayout = { [weak self] in self?.sync() }
    viewport.onReset = { [weak self] in self?.cancel() }
  }

  deinit {
    autoscrollTimer?.invalidate()
  }

  /// A drag must not carry over to the terminal that replaces this one.
  private func cancel() {
    endDrag()
    editMenu.dismissMenu()
    let handlePans = [startHandle, endHandle].flatMap { $0.gestureRecognizers ?? [] }
    for gesture in [touchSelectGesture, pointerSelectGesture] + handlePans {
      gesture.isEnabled = false
      gesture.isEnabled = true
    }
  }

  // MARK: - Commands

  var hasSelection: Bool { viewport.hasSelection }

  func copySelection() {
    guard let text = viewport.selectionText(), !text.isEmpty else { return }
    UIPasteboard.general.string = text
  }

  func selectAll() {
    viewport.selectAll()
    if selectedByTouch { presentMenu() }
  }

  func clearSelection() {
    guard viewport.hasSelection else { return }
    editMenu.dismissMenu()
    viewport.clearSelection()
  }

  // MARK: - Scrolling

  private func sync() {
    syncScroll()
    syncHandles()
  }

  private func syncScroll() {
    isSyncingScroll = true
    defer { isSyncingScroll = false }

    if viewport.programTakesScroll {
      let height = Self.programScrollRange
      if !programScroll || scrollView.contentSize.height != height {
        programScroll = true
        scrollView.contentSize = CGSize(width: 0, height: height)
        scrollView.showsVerticalScrollIndicator = false
        scrollView.decelerationRate = .fast
        recenterProgramScroll()
      }
      return
    }

    if programScroll {
      programScroll = false
      scrollView.showsVerticalScrollIndicator = true
      scrollView.decelerationRate = .normal
    }
    let position = viewport.scrollPosition
    let rowHeight = viewport.cellSize.height
    let size = CGSize(width: 0, height: viewport.bounds.height + CGFloat(position.lastRow) * rowHeight)
    if scrollView.contentSize != size {
      scrollView.contentSize = size
      scrollView.indicatorStyle = viewport.backgroundColor?.isDark == false ? .black : .white
    }
    // Equal rows keep the partial-row offset, so a slow drag is not rounded away.
    if Int((scrollView.contentOffset.y / rowHeight).rounded()) != position.row {
      scrollView.contentOffset.y = CGFloat(position.row) * rowHeight
    }
  }

  private func recenterProgramScroll() {
    programScrollOffset = Self.programScrollRange / 2
    scrollView.contentOffset.y = programScrollOffset
  }

  private func scrollProgram() {
    let pan = scrollView.panGestureRecognizer
    if pan.state == .began || pan.state == .changed { programScrollPoint = pan.location(in: viewport) }
    let rows = Int((scrollView.contentOffset.y - programScrollOffset) / Self.programScrollStep)
    guard rows != 0 else { return }
    programScrollOffset += CGFloat(rows) * Self.programScrollStep
    let point = programScrollPoint ?? CGPoint(x: viewport.bounds.midX, y: viewport.bounds.midY)
    if let input = viewport.scrollInput(rows: rows, at: point) { onProgramScroll?(input) }
  }

  private func scrollingEnded() {
    if programScroll {
      isSyncingScroll = true
      recenterProgramScroll()
      isSyncingScroll = false
    } else if landsAtBottom {
      // Output that arrived during the fling moved the bottom past where it was aimed.
      viewport.scrollToBottom()
    }
    landsAtBottom = false
  }

  // MARK: - Selecting

  @objc
  private func handleTap(_ gesture: UITapGestureRecognizer) {
    if viewport.selectionContains(gesture.location(in: viewport)) {
      selectedByTouch = true
      viewport.setNeedsLayout()
      presentMenu()
      return
    }
    clearSelection()
    onFocus?()
  }

  @objc
  private func handleTouchSelect(_ gesture: UILongPressGestureRecognizer) {
    let point = gesture.location(in: viewport)
    switch gesture.state {
    case .began:
      editMenu.dismissMenu()
      selectedByTouch = true
      // Freeze the text the user pressed on; output keeps streaming until the menu opens.
      pressedText = viewport.viewportText(unwrap: true)
      viewport.beginSelection(at: point, time: nil)
      beginDrag(at: point, showsLoupe: true) { [viewport] in viewport.extendSelection(to: $0) }
    case .changed:
      moveDrag(to: point)
    case .ended, .cancelled, .failed:
      viewport.endSelection(at: point)
      endDrag()
      if gesture.state == .ended { presentMenu(at: point) } else { pressedText = nil }
    default:
      break
    }
  }

  @objc
  private func handlePointerSelect(_ gesture: UILongPressGestureRecognizer) {
    let point = gesture.location(in: viewport)
    switch gesture.state {
    case .began:
      editMenu.dismissMenu()
      selectedByTouch = false
      viewport.beginSelection(at: point, time: ProcessInfo.processInfo.systemUptime)
      beginDrag(at: point, showsLoupe: false) { [viewport] in viewport.extendSelection(to: $0) }
    case .changed:
      moveDrag(to: point)
    case .ended, .cancelled, .failed:
      viewport.endSelection(at: point)
      endDrag()
      if gesture.state == .ended { onFocus?() }
    default:
      break
    }
  }

  @objc
  private func handleSelectionHandlePan(_ gesture: UIPanGestureRecognizer) {
    guard let handle = gesture.view as? TerminalSelectionHandle else { return }
    let touch = gesture.location(in: viewport)
    switch gesture.state {
    case .began:
      // The finger rests beside the text it moves, so keep its distance from the end cell.
      guard let cell = handle.cell else { return }
      handleOffset = CGSize(width: cell.midX - handleTouchDown.x, height: cell.midY - handleTouchDown.y)
      editMenu.dismissMenu()
      viewport.grabSelectionEnd(handle.end)
      let point = handlePoint(touch)
      beginDrag(at: point, showsLoupe: true) { [viewport] in viewport.moveSelectionEnd(to: $0) }
      moveDrag(to: point)
    case .changed:
      moveDrag(to: handlePoint(touch))
    case .ended, .cancelled, .failed:
      endDrag()
      if gesture.state == .ended { presentMenu() }
    default:
      break
    }
  }

  private func handlePoint(_ touch: CGPoint) -> CGPoint {
    CGPoint(x: touch.x + handleOffset.width, y: touch.y + handleOffset.height)
  }

  private func beginDrag(at point: CGPoint, showsLoupe: Bool, extend: @escaping (CGPoint) -> Void) {
    dragPoint = point
    extendDrag = extend
    if showsLoupe, #available(iOS 17.0, *) {
      loupe = UITextLoupeSession.begin(at: point, fromSelectionWidgetView: nil, in: viewport)
    }
  }

  private func moveDrag(to point: CGPoint) {
    guard let extendDrag else { return }
    dragPoint = point
    extendDrag(point)
    if #available(iOS 17.0, *) {
      (loupe as? UITextLoupeSession)?.move(to: point, withCaretRect: .null, trackingCaret: false)
    }
    guard autoscrollRows(at: point) != 0 else {
      autoscrollTimer?.invalidate()
      autoscrollTimer = nil
      return
    }
    guard autoscrollTimer == nil else { return }
    let timer = Timer(timeInterval: Self.autoscrollInterval, repeats: true) { [weak self] _ in self?.autoscroll() }
    RunLoop.main.add(timer, forMode: .common)
    autoscrollTimer = timer
  }

  private func endDrag() {
    autoscrollTimer?.invalidate()
    autoscrollTimer = nil
    dragPoint = nil
    extendDrag = nil
    if #available(iOS 17.0, *) { (loupe as? UITextLoupeSession)?.invalidate() }
    loupe = nil
    viewport.setNeedsLayout()
  }

  private func autoscroll() {
    guard let dragPoint, let extendDrag else { return }
    viewport.scroll(rows: autoscrollRows(at: dragPoint))
    extendDrag(dragPoint)
  }

  /// Faster the further the drag is past the edge, up to six rows a tick.
  private func autoscrollRows(at point: CGPoint) -> Int {
    let bottom = viewport.grid.height * viewport.cellSize.height
    let distance = point.y < 0 ? point.y : max(point.y - bottom, 0)
    guard distance != 0 else { return 0 }
    return (distance < 0 ? -1 : 1) * (1 + Int(min(abs(distance), 50) / 10))
  }

  private func syncHandles() {
    guard !viewport.isHoldingFrame else { return }
    let cells = selectedByTouch ? viewport.selectionEndCells() : (nil, nil)
    let menuMoved = startHandle.cell != cells.0 || endHandle.cell != cells.1
    startHandle.place(at: cells.0)
    endHandle.place(at: cells.1)
    if menuMoved { editMenu.updateVisibleMenuPosition(animated: false) }
  }

  // MARK: - Menu

  private func presentMenu(at point: CGPoint? = nil) {
    let source = point ?? CGPoint(x: selectionBounds.midX, y: selectionBounds.minY)
    let configuration = UIEditMenuConfiguration(identifier: nil, sourcePoint: source)
    // Above the text, clear of the end handle.
    configuration.preferredArrowDirection = .down
    editMenu.presentEditMenu(with: configuration)
  }

  private var selectionBounds: CGRect {
    let cells = viewport.selectionEndCells()
    let top = cells.start?.minY ?? 0
    let bottom = cells.end?.maxY ?? viewport.bounds.height
    if let start = cells.start, let end = cells.end, start.minY == end.minY { return start.union(end) }
    return CGRect(x: 0, y: top, width: viewport.bounds.width, height: max(bottom - top, 0))
  }

  private static func command(_ action: Selector, in elements: [UIMenuElement]) -> UIMenuElement? {
    for element in elements {
      if let command = element as? UICommand, command.action == action { return command }
      if let menu = element as? UIMenu, let command = command(action, in: menu.children) { return command }
    }
    return nil
  }
}

extension TerminalInteraction: UIScrollViewDelegate {
  func scrollViewDidScroll(_ scrollView: UIScrollView) {
    guard !isSyncingScroll, viewport.hasTerminal else { return }
    guard programScroll == viewport.programTakesScroll else {
      syncScroll()
      return
    }
    if programScroll {
      scrollProgram()
    } else {
      viewport.scroll(toRow: Int((scrollView.contentOffset.y / viewport.cellSize.height).rounded()))
    }
  }

  func scrollViewWillBeginDragging(_ scrollView: UIScrollView) {
    landsAtBottom = false
    editMenu.dismissMenu()
  }

  func scrollViewWillEndDragging(
    _ scrollView: UIScrollView, withVelocity velocity: CGPoint,
    targetContentOffset: UnsafeMutablePointer<CGPoint>
  ) {
    let bottom = scrollView.contentSize.height - scrollView.bounds.height
    landsAtBottom = targetContentOffset.pointee.y >= bottom - viewport.cellSize.height / 2
  }

  func scrollViewDidEndDragging(_ scrollView: UIScrollView, willDecelerate decelerate: Bool) {
    if !decelerate { scrollingEnded() }
  }

  func scrollViewDidEndDecelerating(_ scrollView: UIScrollView) {
    scrollingEnded()
  }
}

extension TerminalInteraction: UIGestureRecognizerDelegate {
  func gestureRecognizer(_ gesture: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
    guard let handle = touch.view as? TerminalSelectionHandle else { return true }
    guard gesture.view === handle else { return false }
    handleTouchDown = touch.location(in: viewport)
    return true
  }

  // Right-click and Control-click belong to the edit menu.
  func gestureRecognizer(_ gesture: UIGestureRecognizer, shouldReceive event: UIEvent) -> Bool {
    gesture !== pointerSelectGesture
      || !(event.buttonMask.contains(.secondary) || event.modifierFlags.contains(.control))
  }
}

extension TerminalInteraction: UIEditMenuInteractionDelegate {
  func editMenuInteraction(
    _ interaction: UIEditMenuInteraction, menuFor configuration: UIEditMenuConfiguration,
    suggestedActions: [UIMenuElement]
  ) -> UIMenu? {
    // The hidden input field would otherwise add actions such as Scan Text or Writing Tools.
    // Keep the system commands: they are localized, and Paste reads without a paste prompt.
    var children = [
      #selector(UIResponderStandardEditActions.copy(_:)),
      #selector(UIResponderStandardEditActions.paste(_:)),
      #selector(UIResponderStandardEditActions.selectAll(_:)),
    ].compactMap { Self.command($0, in: suggestedActions) }
    defer { pressedText = nil }
    if let text = pressedText ?? viewport.viewportText(unwrap: true),
      !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
      children.append(
        UIAction(title: "View as Text", image: UIImage(systemName: "doc.plaintext")) { [weak self] _ in
          self?.onViewText?(text)
        })
    }
    return children.isEmpty ? nil : UIMenu(children: children)
  }

  func editMenuInteraction(
    _ interaction: UIEditMenuInteraction, targetRectFor configuration: UIEditMenuConfiguration
  ) -> CGRect {
    viewport.hasSelection
      ? selectionBounds : CGRect(origin: configuration.sourcePoint, size: .zero)
  }
}

extension TerminalInteraction: UIPointerInteractionDelegate {
  func pointerInteraction(_ interaction: UIPointerInteraction, styleFor region: UIPointerRegion) -> UIPointerStyle? {
    UIPointerStyle(shape: .verticalBeam(length: viewport.cellSize.height), constrainedAxes: [])
  }
}

/// A selection end: a bar at the edge of its cell with a knob, inside a finger-sized touch area.
private final class TerminalSelectionHandle: UIView {
  let end: VTTerminalViewport.SelectionEnd
  private(set) var cell: CGRect?
  weak var sibling: TerminalSelectionHandle?
  private let bar = UIView()
  private let knob = UIView()

  init(end: VTTerminalViewport.SelectionEnd) {
    self.end = end
    super.init(frame: .zero)
    for part in [bar, knob] {
      part.backgroundColor = .tintColor
      part.isUserInteractionEnabled = false
      addSubview(part)
    }
    knob.layer.cornerRadius = 5
  }

  required init?(coder: NSCoder) {
    return nil
  }

  // Around a short word both touch areas cover both knobs, so the nearer knob takes the touch.
  override func point(inside point: CGPoint, with event: UIEvent?) -> Bool {
    guard super.point(inside: point, with: event) else { return false }
    guard let sibling, !sibling.isHidden else { return true }
    return knobDistance(from: point) <= sibling.knobDistance(from: convert(point, to: sibling))
  }

  private func knobDistance(from point: CGPoint) -> CGFloat {
    hypot(point.x - knob.center.x, point.y - knob.center.y)
  }

  func place(at cell: CGRect?) {
    self.cell = cell
    isHidden = cell == nil
    guard let cell else { return }
    let edge = end == .start ? cell.minX : cell.maxX
    // Fingers aim for the knob, so most of the touch area is on its side of the cell.
    let top: CGFloat = end == .start ? 30 : 8
    frame = CGRect(x: edge - 22, y: cell.minY - top, width: 44, height: cell.height + 38)
    bar.frame = CGRect(x: 21, y: top, width: 2, height: cell.height)
    knob.frame = CGRect(x: 17, y: end == .start ? top - 8 : top + cell.height - 2, width: 10, height: 10)
  }
}

private extension UIColor {
  var isDark: Bool {
    var white: CGFloat = 0
    return getWhite(&white, alpha: nil) && white < 0.5
  }
}
