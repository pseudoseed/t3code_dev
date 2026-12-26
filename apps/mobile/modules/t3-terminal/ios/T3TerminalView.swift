import ExpoModulesCore
import Foundation
import UIKit

/// While a text field is first responder, iPadOS may consume presses before pressesBegan.
/// Priority UIKeyCommands capture terminal shortcuts before the text-input system handles them.
private enum TerminalHardwareKeyEncoder {
  private static let controlInputs = "abcdefghijklmnopqrstuvwxyz@[\\]^_-? "
  // Without Shift only: Ctrl+Shift+/ is Ctrl+?, which sends a different control.
  private static let unshiftedControlInputs = "/2345678"

  static func makeKeyCommands(action: Selector) -> [UIKeyCommand] {
    var commands: [UIKeyCommand] = []

    let specialInputs = [
      UIKeyCommand.inputEscape,
      UIKeyCommand.inputUpArrow,
      UIKeyCommand.inputDownArrow,
      UIKeyCommand.inputLeftArrow,
      UIKeyCommand.inputRightArrow,
      "\t",
    ]
    for input in specialInputs {
      commands.append(makeCommand(input: input, modifierFlags: [], action: action))
    }
    commands.append(makeCommand(input: "\t", modifierFlags: .shift, action: action))

    for character in controlInputs {
      commands.append(makeCommand(input: String(character), modifierFlags: .control, action: action))
      commands.append(
        makeCommand(input: String(character), modifierFlags: [.control, .shift], action: action)
      )
    }
    for character in unshiftedControlInputs {
      commands.append(makeCommand(input: String(character), modifierFlags: .control, action: action))
    }

    return commands
  }

  private static func makeCommand(
    input: String,
    modifierFlags: UIKeyModifierFlags,
    action: Selector
  ) -> UIKeyCommand {
    let command = UIKeyCommand(input: input, modifierFlags: modifierFlags, action: action)
    command.wantsPriorityOverSystemBehavior = true
    return command
  }

  static func sequence(input: String, modifiers: UIKeyModifierFlags) -> String? {
    switch input {
    case UIKeyCommand.inputEscape:
      return "\u{1B}"
    case UIKeyCommand.inputUpArrow:
      return "\u{1B}[A"
    case UIKeyCommand.inputDownArrow:
      return "\u{1B}[B"
    case UIKeyCommand.inputRightArrow:
      return "\u{1B}[C"
    case UIKeyCommand.inputLeftArrow:
      return "\u{1B}[D"
    case "\t":
      return modifiers.contains(.shift) ? "\u{1B}[Z" : "\t"
    default:
      break
    }

    guard modifiers.contains(.control) else { return nil }
    guard let scalar = input.lowercased().unicodeScalars.first else { return nil }
    return controlSequence(for: scalar)
  }

  private static func controlSequence(for scalar: Unicode.Scalar) -> String? {
    switch scalar {
    case "a"..."z":
      return UnicodeScalar(scalar.value - 96).map(String.init)
    case " ", "@", "2":
      return "\u{00}"
    case "[", "3":
      return "\u{1B}"
    case "\\", "4":
      return "\u{1C}"
    case "]", "5":
      return "\u{1D}"
    case "^", "6":
      return "\u{1E}"
    case "_", "-", "/", "7":
      return "\u{1F}"
    case "?", "8":
      return "\u{7F}"
    default:
      return nil
    }
  }
}

private enum TerminalInputSequence {
  /// Terminal Enter is carriage return. Sending line feed instead is Ctrl+J,
  /// which raw-mode TUIs may interpret as the literal J key.
  static let carriageReturn = "\r"

  static func normalizingReturn(_ input: String) -> String {
    switch input {
    case "\n", "\r\n":
      return carriageReturn
    default:
      return input
    }
  }
}

private final class TerminalInputField: UITextField {
  var onDeleteBackward: (() -> Void)?
  var onInsert: ((String) -> Void)?
  var onPaste: (() -> Void)?
  weak var interaction: TerminalInteraction?

  private static let hardwareKeyCommands = TerminalHardwareKeyEncoder.makeKeyCommands(
    action: #selector(handleHardwareKeyCommand(_:))
  )

  // While an IME composes, arrows, Tab and Escape pick or cancel candidates instead.
  override var keyCommands: [UIKeyCommand]? {
    markedTextRange == nil ? Self.hardwareKeyCommands : nil
  }

  override func deleteBackward() {
    // With retained text after the caret, deleting the sentinel would make the diff erase the
    // character before that text; with nothing before the caret, Backspace does nothing.
    if markedTextRange == nil, let selection = selectedTextRange, selection.isEmpty,
      text?.hasPrefix(T3TerminalView.inputSentinel) == true,
      offset(from: beginningOfDocument, to: selection.start) == 1,
      offset(from: selection.start, to: endOfDocument) > 0 {
      return
    }
    // Backspace edits marked or committed field text first; the field diff sends that DEL.
    if markedTextRange == nil, !hasText {
      onDeleteBackward?()
    }
    super.deleteBackward()
  }

  override func canPerformAction(_ action: Selector, withSender sender: Any?) -> Bool {
    switch action {
    case #selector(copy(_:)): return interaction?.hasSelection == true
    case #selector(selectAll(_:)): return interaction != nil
    default: return super.canPerformAction(action, withSender: sender)
    }
  }

  override func copy(_ sender: Any?) {
    interaction?.copySelection()
  }

  override func selectAll(_ sender: Any?) {
    interaction?.selectAll()
  }

  // System pastes must bypass typed input to preserve paste encoding and chunking.
  override func paste(_ sender: Any?) {
    // Commit an in-progress composition first so it reaches the PTY ahead of the paste.
    if markedTextRange != nil {
      unmarkText()
      sendActions(for: .editingChanged)
    }
    onPaste?()
  }

  @objc
  private func handleHardwareKeyCommand(_ command: UIKeyCommand) {
    guard let input = command.input else { return }
    guard let sequence = TerminalHardwareKeyEncoder.sequence(
      input: input,
      modifiers: command.modifierFlags
    ) else { return }
    onInsert?(sequence)
  }
}

private extension UIColor {
  convenience init(hexString: String) {
    let sanitized = hexString.replacingOccurrences(of: "#", with: "")
    let value = Int(sanitized, radix: 16) ?? 0
    self.init(
      red: CGFloat((value >> 16) & 0xFF) / 255,
      green: CGFloat((value >> 8) & 0xFF) / 255,
      blue: CGFloat(value & 0xFF) / 255,
      alpha: 1
    )
  }
}

public final class T3TerminalView: ExpoView, UITextFieldDelegate {
  private let terminalViewport = VTTerminalViewport()

  private let inputField = TerminalInputField()
  private lazy var interaction = TerminalInteraction(viewport: terminalViewport)
  private var lastViewportSize: CGSize = .zero
  private var lastContentScale: CGFloat = 0
  private var lastReportedGrid: (cols: Int, rows: Int)?
  /// Sizes sent since the shared grid last matched one; the server's grid lags behind them.
  private var reportedGrids: [[Int]] = []
  private var lastAppliedBuffer = ""
  private var streamedOutput: TerminalOutputBuffer?
  // The keyboard stops repeating a held delete once nothing precedes the caret, so the field
  // always starts with this invisible character; deleting it sends DEL and puts it back.
  fileprivate static let inputSentinel = "\u{200B}"
  private var sentInput = ""

  private var surfaceCreationFailed = false
  private var backgroundColorValue = UIColor(hexString: "#24292e")

  let onInput = EventDispatcher()
  let onResize = EventDispatcher()
  let onCapture = EventDispatcher()
  let onPaste = EventDispatcher()
  /// "screen" includes scrollback; anything else reads the viewport.
  var captureScope = "viewport"
  private var hasPendingCapture = false
  var captureRequest: Double = 0 {
    didSet {
      guard captureRequest > 0, captureRequest != oldValue else { return }
      // Read after the whole prop batch so a captureScope sent alongside is applied first.
      hasPendingCapture = true
    }
  }

  func capturePendingRequest() {
    guard hasPendingCapture else { return }
    hasPendingCapture = false
    let text = (captureScope == "screen" ? terminalViewport.screenText() : readViewportText()) ?? ""
    // Android joins snapshot rows with "\n" and trims each row's trailing whitespace, so do
    // the same here: identical terminal content must capture identically on both platforms.
    let normalized = text.split(separator: "\n", omittingEmptySubsequences: false)
      .map { row -> String in
        var line = String(row)
        // Kotlin's trimEnd only strips ASCII whitespace; match it exactly.
        while let last = line.last, last.isASCII && last.isWhitespace { line.removeLast() }
        return line
      }
      .joined(separator: "\n")
    onCapture(["text": normalized])
  }

  var terminalKey: String = "" {
    didSet {
      accessibilityIdentifier = "t3-terminal-\(terminalKey)"
      if oldValue != terminalKey {
        lastReportedGrid = nil
        resetSurface()
      }
    }
  }

  // Expo sets a batch's props in no fixed order, so the buffer waits for the whole batch:
  // output fed before the same batch's sharedGrid lands would be drawn, and clipped, at the
  // previous grid.
  var initialBuffer: String = "" {
    didSet {
      hasPendingBuffer = true
    }
  }
  private var hasPendingBuffer = false

  // The PTY grid shared by every attached client, or empty before the server reports one.
  // The surface draws this grid so its wrapping and cursor match the PTY; the view's own
  // fit still goes out through onResize.
  var sharedGrid: [Int] = [] {
    didSet {
      guard oldValue != sharedGrid else { return }
      if let latest = reportedGrids.last, latest == sharedGrid || !reportedGrids.contains(sharedGrid) {
        reportedGrids = [latest]
      }
      resizeSurface()
    }
  }

  var fontSize: CGFloat = 10 {
    didSet {
      guard oldValue != fontSize else { return }
      inputField.font = terminalMonoFont(family: fontFamily, size: max(fontSize, 13))
      applyConfigInPlace()
    }
  }

  /// A React Native family name; `ui-monospace` selects the system monospace font.
  var fontFamily: String = "ui-monospace" {
    didSet {
      guard oldValue != fontFamily else { return }
      inputField.font = terminalMonoFont(family: fontFamily, size: max(fontSize, 13))
      applyConfigInPlace()
    }
  }

  var focusRequest: Double = 0 {
    didSet {
      guard oldValue != focusRequest else { return }
      DispatchQueue.main.async { [weak self] in
        self?.requestKeyboardFocus()
      }
    }
  }

  var readOnly = false {
    didSet {
      if readOnly {
        inputField.resignFirstResponder()
      }
    }
  }

  var autoFocus = true {
    didSet {
      guard oldValue != autoFocus else { return }
      if autoFocus {
        requestKeyboardFocus()
      } else {
        inputField.resignFirstResponder()
      }
    }
  }

  // Colors arrive through themeConfig and the hex props; the scheme stays for contract parity.
  var appearanceScheme: String = "dark"

  var themeConfig: String = "" {
    didSet {
      guard oldValue != themeConfig else { return }
      applyConfigInPlace()
    }
  }

  var backgroundColorHex: String = "#24292e" {
    didSet {
      backgroundColorValue = UIColor(hexString: backgroundColorHex)
      applyTheme()
    }
  }

  var foregroundColorHex: String = "#d1d5da" {
    didSet {
      updateVTTheme()
    }
  }
  var mutedForegroundColorHex: String = "#959da5"

  public required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    terminalViewport.onReply = { [weak self] reply in
      self?.emitInput(reply, fromUser: false)
    }

    applyTheme()
    clipsToBounds = true
    // The real scale arrives with the window; layoutSubviews corrects it.
    contentScaleFactor = traitCollection.displayScale

    terminalViewport.clipsToBounds = true
    terminalViewport.contentScaleFactor = contentScaleFactor
    terminalViewport.translatesAutoresizingMaskIntoConstraints = false
    terminalViewport.isUserInteractionEnabled = true

    inputField.delegate = self
    inputField.backgroundColor = UIColor.clear
    inputField.textColor = UIColor.clear
    inputField.tintColor = UIColor.clear
    inputField.font = terminalMonoFont(family: fontFamily, size: max(fontSize, 13))
    inputField.placeholder = ""
    inputField.autocorrectionType = .no
    inputField.autocapitalizationType = .none
    inputField.spellCheckingType = .no
    inputField.smartDashesType = .no
    inputField.smartQuotesType = .no
    inputField.smartInsertDeleteType = .no
    inputField.returnKeyType = .send
    inputField.keyboardType = .default
    inputField.enablesReturnKeyAutomatically = false
    inputField.translatesAutoresizingMaskIntoConstraints = false
    inputField.alpha = 0.02
    inputField.isAccessibilityElement = false
    inputField.accessibilityElementsHidden = true
    inputField.addTarget(self, action: #selector(handleInputEditingDidBegin), for: .editingDidBegin)
    inputField.addTarget(self, action: #selector(handleInputEditingChanged), for: .editingChanged)
    inputField.onDeleteBackward = { [weak self] in
      self?.emitInput("\u{7F}")
    }
    inputField.onInsert = { [weak self] data in
      self?.emitInput(data)
      self?.resetInputField()
    }
    inputField.onPaste = { [weak self] in
      self?.emitPaste()
    }

    inputField.interaction = interaction
    interaction.onFocus = { [weak self] in
      self?.claimGrid()
      self?.requestKeyboardFocus()
    }
    interaction.onProgramScroll = { [weak self] in self?.emitInput($0, fromUser: false) }
    interaction.onViewText = { [weak self] in self?.presentTextSelection($0) }

    addSubview(terminalViewport)
    addSubview(inputField)

    NSLayoutConstraint.activate([
      terminalViewport.leadingAnchor.constraint(equalTo: leadingAnchor),
      terminalViewport.trailingAnchor.constraint(equalTo: trailingAnchor),
      terminalViewport.topAnchor.constraint(equalTo: topAnchor),
      terminalViewport.bottomAnchor.constraint(equalTo: bottomAnchor),

      inputField.trailingAnchor.constraint(equalTo: trailingAnchor),
      inputField.topAnchor.constraint(equalTo: bottomAnchor, constant: 8),
      inputField.widthAnchor.constraint(equalToConstant: 1),
      inputField.heightAnchor.constraint(equalToConstant: 1),
    ])
  }

  deinit {
    destroySurface()
  }

  public override func layoutSubviews() {
    super.layoutSubviews()
    updateContentScale()

    let viewportSize = terminalViewport.bounds.size
    if !hasSurface {
      createSurfaceIfPossible()
    }

    guard viewportSize != lastViewportSize || contentScaleFactor != lastContentScale else {
      return
    }

    lastViewportSize = viewportSize
    lastContentScale = contentScaleFactor
    resizeSurface()
  }

  public override func didMoveToWindow() {
    super.didMoveToWindow()

    guard window != nil, autoFocus else { return }
    DispatchQueue.main.async { [weak self] in
      self?.requestKeyboardFocus()
    }
  }

  // The space-bar trackpad can move the caret; typing before the sentinel would send it to the PTY.
  public func textFieldDidChangeSelection(_ textField: UITextField) {
    guard textField.markedTextRange == nil,
      textField.text?.hasPrefix(Self.inputSentinel) == true,
      let selection = textField.selectedTextRange,
      let afterSentinel = textField.position(from: textField.beginningOfDocument, offset: 1),
      textField.compare(selection.start, to: afterSentinel) == .orderedAscending
    else { return }
    let end = textField.compare(selection.end, to: afterSentinel) == .orderedAscending ? afterSentinel : selection.end
    textField.selectedTextRange = textField.textRange(from: afterSentinel, to: end)
  }

  public func textFieldShouldReturn(_ textField: UITextField) -> Bool {
    // Return during a composition commits it; that is not Enter.
    guard textField.markedTextRange == nil else { return false }
    emitInput(TerminalInputSequence.carriageReturn)
    resetInputField()
    return false
  }

  private func readViewportText() -> String? {
    return terminalViewport.viewportText()
  }

  // Korean keyboards build a syllable by replacing the committed character before the cursor,
  // so the field keeps what was sent and each change goes out as DELs plus the new suffix.
  // Scalars, not Characters: a Thai or Indic mark joins the previous grapheme, and resending
  // that grapheme after one DEL would leave its base twice in a code-point line editor.
  @objc
  private func handleInputEditingChanged() {
    guard inputField.markedTextRange == nil else { return }
    let text = inputField.text ?? ""
    let fieldScalars = text.unicodeScalars
    let sentScalars = sentInput.unicodeScalars
    let commonCount = zip(fieldScalars, sentScalars).prefix { $0.0 == $0.1 }.count
    let unsent = String(String.UnicodeScalarView(sentScalars.dropFirst(commonCount)))
    let added = String(String.UnicodeScalarView(fieldScalars.dropFirst(commonCount)))
    // Some software keyboards deliver Return as an inserted newline instead of textFieldShouldReturn.
    emitInput(String(repeating: "\u{7F}", count: unsent.count) + TerminalInputSequence.normalizingReturn(added))
    sentInput = text
    // A Hangul syllable never spans whitespace; past the cap, keep the last character to compose onto.
    if text.isEmpty || text.last?.isWhitespace == true {
      resetInputField()
    } else if text.count > 64 {
      let last = Self.inputSentinel + String(text.suffix(1))
      inputField.text = last
      sentInput = last
    }
  }

  private func presentTextSelection(_ text: String) {
    guard let window else { return }
    var responder: UIResponder? = self
    while let current = responder, !(current is UIViewController) {
      responder = current.next
    }
    guard let presenter = responder as? UIViewController,
      presenter.viewIfLoaded?.window === window,
      presenter.presentedViewController == nil,
      !presenter.isBeingPresented,
      !presenter.isBeingDismissed,
      presenter.transitionCoordinator == nil
    else { return }

    inputField.resignFirstResponder()
    let controller = TerminalTextSelectionViewController(
      text: text, font: terminalMonoFont(family: fontFamily, size: max(fontSize, 14)))
    let navigation = UINavigationController(rootViewController: controller)
    navigation.modalPresentationStyle = .pageSheet
    presenter.present(navigation, animated: !UIAccessibility.isReduceMotionEnabled)
  }

  public override func canPerformAction(_ action: Selector, withSender sender: Any?) -> Bool {
    switch action {
    case #selector(UIResponderStandardEditActions.copy(_:)): return interaction.hasSelection
    case #selector(UIResponderStandardEditActions.paste(_:)): return canPaste
    case #selector(UIResponderStandardEditActions.selectAll(_:)): return hasSurface
    default: return super.canPerformAction(action, withSender: sender)
    }
  }

  public override func copy(_ sender: Any?) {
    interaction.copySelection()
  }

  public override func selectAll(_ sender: Any?) {
    interaction.selectAll()
  }

  public override func paste(_ sender: Any?) {
    emitPaste()
  }

  private var canPaste: Bool {
    !readOnly && UIPasteboard.general.hasStrings
  }

  @objc
  private func handleInputEditingDidBegin() {
    // A composition abandoned by losing focus must not reach the PTY with the next keystroke.
    resetInputField()
  }

  func resetInputField() {
    inputField.text = Self.inputSentinel
    sentInput = Self.inputSentinel
  }

  private var hasSurface: Bool {
    terminalViewport.hasTerminal
  }

  private func createSurfaceIfPossible() {
    guard !hasSurface, !surfaceCreationFailed,
      terminalViewport.bounds.width > 0, terminalViewport.bounds.height > 0
    else { return }
    guard terminalViewport.start() else {
      surfaceCreationFailed = true
      return
    }
    updateVTTheme()
    resizeSurface()
    if let streamedOutput {
      feedData(streamedOutput.data)
    } else if !hasPendingBuffer {
      feedBuffer(initialBuffer)
    }
  }

  private func resetSurface() {
    destroySurface()
    lastAppliedBuffer = ""
    lastViewportSize = .zero
    lastContentScale = 0
    surfaceCreationFailed = false
    setNeedsLayout()
  }

  private func applyConfigInPlace() {
    updateVTTheme()
    resizeSurface()
  }

  private func updateVTTheme() {
    terminalViewport.applyTheme(
      foreground: foregroundColorHex, background: backgroundColorHex, config: themeConfig)
  }

  private func destroySurface() {
    terminalViewport.reset()
  }

  func applyPendingBuffer() {
    guard hasPendingBuffer else { return }
    hasPendingBuffer = false
    applyRemoteBuffer(initialBuffer)
  }

  private func applyRemoteBuffer(_ buffer: String) {
    guard streamedOutput == nil else { return }
    guard hasSurface else {
      createSurfaceIfPossible()
      return
    }

    if buffer.isEmpty {
      feedData(Data("\u{1B}[3J\u{1B}[H\u{1B}[2J".utf8))
      lastAppliedBuffer = ""
      return
    }

    if buffer.hasPrefix(lastAppliedBuffer) {
      let suffix = String(buffer.dropFirst(lastAppliedBuffer.count))
      feedData(Data(suffix.utf8))
      lastAppliedBuffer = buffer
      return
    }

    resetSurface()
    createSurfaceIfPossible()
  }

  func writeOutput(_ data: String, reset: Bool) {
    let output = streamedOutput ?? TerminalOutputBuffer()
    let bytes = Data(data.utf8)
    output.write(bytes, reset: reset)
    streamedOutput = output
    if reset {
      resetSurface()
    } else if !hasSurface {
      createSurfaceIfPossible()
    } else {
      feedData(bytes)
    }
  }

  private func feedBuffer(_ buffer: String) {
    guard !buffer.isEmpty else { return }
    feedData(Data(buffer.utf8))
    lastAppliedBuffer = buffer
  }

  private func feedData(_ data: Data) {
    terminalViewport.feed(data)
  }

  private func resizeSurface() {
    guard hasSurface else { return }
    let font = terminalMonoFont(family: fontFamily, size: max(fontSize, 1))
    let scale = max(contentScaleFactor, 1)
    let fitted = terminalViewport.fittedGrid(font: font, scale: scale)
    emitResize(cols: fitted.cols, rows: fitted.rows)
    terminalViewport.resize(
      font: font, scale: scale, sharedGrid: sharedGrid, clampsToFit: reportedGrids.contains(sharedGrid))
  }

  private func emitEstimatedResize() {
    guard bounds.width > 0, bounds.height > 0 else { return }

    let cellWidth = max(fontSize * 0.62, 1)
    let cellHeight = max(fontSize * 1.35, 1)
    let cols = max(20, min(400, Int(bounds.width / cellWidth)))
    let terminalHeight = max(bounds.height, 0)
    let rows = max(5, min(200, Int(terminalHeight / cellHeight)))
    emitResize(cols: cols, rows: rows)
  }

  private func emitResize(cols: Int, rows: Int) {
    guard lastReportedGrid?.cols != cols || lastReportedGrid?.rows != rows else {
      return
    }

    lastReportedGrid = (cols, rows)
    reportedGrids = (reportedGrids + [[cols, rows]]).suffix(8)
    onResize([
      "cols": cols,
      "rows": rows,
    ])
  }

  /// The client in use owns the PTY size, so acting here takes it back from another client.
  /// Reporting an unchanged size is what tells JS that the user acted.
  private func claimGrid() {
    guard !readOnly, sharedGrid.count == 2, let own = lastReportedGrid,
      own.cols != sharedGrid[0] || own.rows != sharedGrid[1]
    else { return }
    lastReportedGrid = nil
    emitResize(cols: own.cols, rows: own.rows)
  }

  private func updateContentScale() {
    // The trait collection follows the scene the view is in, which matters once
    // iPhone apps run resizable and on external displays; UIScreen.main does not.
    let scale = traitCollection.displayScale
    if contentScaleFactor != scale {
      contentScaleFactor = scale
    }
  }

  private func requestKeyboardFocus() {
    guard window != nil, !readOnly else { return }
    inputField.becomeFirstResponder()
  }

  private func emitInput(_ data: String, fromUser: Bool = true) {
    guard !readOnly, !data.isEmpty else { return }
    // Ghostty's scroll-to-bottom = keystroke. A viewport left in scrollback stays pinned, so a
    // later clear (ED 3) would leave it below the top of the screen.
    if fromUser {
      claimGrid()
      interaction.clearSelection()
      terminalViewport.scrollToBottom()
    }
    onInput(["data": data])
  }

  private func emitPaste() {
    guard let text = UIPasteboard.general.string, !text.isEmpty else { return }
    claimGrid()
    interaction.clearSelection()
    terminalViewport.scrollToBottom()
    onPaste(["text": text])
  }

  private func applyTheme() {
    backgroundColor = backgroundColorValue
    terminalViewport.backgroundColor = backgroundColorValue
    updateVTTheme()
  }

}

func terminalMonoFont(family: String, size: CGFloat) -> UIFont {
  if family != "ui-monospace", let font = UIFont(name: family, size: size) {
    return font
  }
  return .monospacedSystemFont(ofSize: size, weight: .regular)
}
