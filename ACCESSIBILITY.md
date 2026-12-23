# Accessibility

Oxygen Low's Software (https://oxygenlow.com) aims to be usable by as many people as possible, including people who use screen readers, keyboard navigation, magnification, high-contrast themes, or reduced-motion settings.

This document describes the accessibility features currently implemented in the web application, notes known limitations, and explains how to report accessibility barriers. It covers the web app at oxygenlow.com; the desktop and Android clients are separate codebases and are not covered here.

> [!NOTE]
> This document describes the current implementation. We have not completed a formal third-party WCAG audit, so this is not a claim of full conformance with any standard.

## What is implemented

### Semantic structure and navigation

- Pages use a single shell with `header`, `nav`, `aside`, and `main` landmarks, along with page headings.
- The initial HTML (`index.html` and the server-rendered fallback) includes a screen-reader-only heading, site description, and a `Site Navigation` landmark so content is available before JavaScript loads. A `<noscript>` fallback provides links to the main sections.
- Each page updates `document.title` through `usePageTitle`, keeping the browser tab and history readable per route.
- The active language is written to the `<html lang="…">` attribute so screen readers pronounce content correctly.
- The mobile menu button exposes `aria-label` and `aria-expanded`. The sidebar edge triggers are focusable and activate with Enter or Space.
- The viewport meta tag allows pinch-zoom and browser scaling.

### Localization

- The interface is translated into English, Spanish, Russian, Japanese, Korean, and Simplified Chinese, with English as the fallback for untranslated strings.
- Language selection is available in the account settings and is announced with an accessible label.

### Keyboard access

- Interactive elements use native links and buttons, and the UI component library is built on Radix UI primitives, which provide focus management, Escape-to-close behavior, focus trapping in dialogs and sheets, and focus restoration.
- Components use visible `focus-visible` ring styles driven by the theme's `--ring` color token. Dialog and sheet close buttons include screen-reader-only "Close" text.
- Custom widgets with keyboard support include:
  - The Web Browser address bar, which is a labelled `combobox` with `listbox` suggestions navigable by Arrow keys, Enter, and Escape.
  - Sudoku, which supports arrow-key movement and number/Backspace/Delete entry.
  - The Chatbot, which supports Enter to send, Shift+Enter for a new line, and Arrow keys to move between images, plus labelled sidebar, attachment, send, stop, and image controls.
  - Music Studio sliders exposed as `role="slider"` with Arrow, Home, and End key handling.
  - Pixel Art Studio and Music Studio keyboard shortcuts, and game/agent keyboard controls where applicable.
  - Support ticket cards are focusable and open with Enter or Space.
- Toggle controls use `aria-pressed` or switch/checkbox semantics, and icon-only controls carry `aria-label` text (including translated labels).

### Screen readers and announcements

- Status and error messages use `role="status"`, `role="alert"`, and `aria-live="polite"` in areas such as AI review dialogs, admin views, and the cookie consent UI.
- Toast notifications use Radix Toast and Sonner, which provide built-in live-region announcements.
- Content images include `alt` text, and decorative images use empty `alt=""`.
- Loading states expose `aria-busy` in the app shell skeleton and several tool views.

### Visual customization and motion

- Users can choose from multiple themes, including a light (`White/Light`) theme and a `Black/Dark` theme, set custom primary and background colors, toggle the gradient background, upload a custom font, or pick from built-in fonts.
- Reduced-motion preferences are respected for the animated code background (both in CSS and in the Chatbot's JavaScript background) and spinners in the encrypted API access UI use `motion-safe:animate-spin`. Animated code snippets stop animating under `prefers-reduced-motion: reduce`.

### Cookie consent

- The cookie consent banner is exposed as a `role="dialog"` with `aria-live="polite"`, uses real `<button>` elements, and provides labelled checkbox inputs for each consent category. The necessary category is checked and disabled.

## Known limitations

We are actively improving accessibility. Current known gaps include:

- **No skip link.** The app shell does not provide a "Skip to main content" link, and route changes do not move focus to the new page content or announce the change.
- **Canvas and 3D tools.** Canvas-based and 3D experiences (such as 3D scenes, Pixel Art Studio, Image Studio, and Game Studio viewports) rely heavily on pointer interaction and do not have complete keyboard equivalents or text alternatives for visual content.
- **Off-canvas sidebar.** When the sidebar is closed, it is moved off-screen with CSS rather than `inert`/`aria-hidden`, so its links may remain reachable in the tab order.
- **Form labeling.** Some forms use visual labels without programmatically associating them to inputs, and a few custom controls use `div` elements with `role="button"` instead of native buttons.
- **Motion.** Reduced-motion support is targeted rather than global; transitions and animations outside the areas listed above may still play.
- **Contrast and custom themes.** Some hard-coded color combinations may not meet WCAG AA contrast, and user-selected custom colors or uploaded fonts can reduce contrast or readability.
- **Consent banner focus.** The cookie banner does not currently trap focus or close with Escape.
- **Loading announcements.** A few loading spinners (for example the initial page loader and protected-route spinner) do not expose status text to assistive technology.
- **Right-to-left languages.** All currently supported languages are left-to-right; RTL layout support is not implemented.
- **Automated testing.** There is no automated accessibility test suite (such as axe) running in CI; checks are manual.

## Reporting accessibility issues

If you encounter a barrier, please tell us so we can fix it:

- Submit a support ticket at https://oxygenlow.com/support (sign-in required). Choose **Bug Report** or **Other** as the type.
- Or email **support@oxygenlow.com** with "Accessibility" in the subject.

Including the page URL, your browser and assistive technology (if any), and the steps that caused the issue helps us reproduce and address it faster.

## For contributors

When adding or changing UI:

- Prefer Radix UI primitives for dialogs, menus, selects, tabs, tooltips, and other interactive widgets.
- Use native `button` and `a` elements; add `aria-label` to icon-only controls and `aria-pressed`/`aria-expanded` to toggles.
- Associate every form label with its control, and provide `alt` text for meaningful images.
- Add user-visible strings and accessible labels to every language file in `client/locales`.
- Test changes with keyboard-only navigation, a screen reader, browser zoom, and `prefers-reduced-motion` enabled.
