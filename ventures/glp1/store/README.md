# App Store Screenshots (iPhone)

Generated automatically from the offline launch build (`dist-launch`, without `VITE_COUNT_URL`) on the `iPhone 17 Pro Max` iOS Simulator (`1320 × 2868` px, opaque sRGB PNG).

## Outputs (`ios/`)

1. `ios/01-shots-and-pills.png` — Two phones side by side (weekly shot Today and daily pill Today). Caption: `Log shots and pills in one place`
2. `ios/02-no-sign-up.png` — First setup screen. Caption: `No sign-up. Your records are stored on your phone.`
3. `ios/03-export-records.png` — Me screen with Backup and export in view. Caption: `Export all your records any time`

## Fixtures (`fixtures/`)

- `fixtures/weekly-shot.json` — Synthetic 4-week weekly shot backup (`semaglutide-wl`, `region: "OTHER"`, no brand, weights in `lb`).
- `fixtures/daily-pill.json` — Synthetic 4-week daily pill backup (`orforglipron`, `region: "OTHER"`, no brand, weights in `lb`).

All fixture dates are shifted dynamically at runtime to the current US calendar day, while keeping local morning times consistent and setting the simulator status bar and in-app clock to `9:41` for reproducible output.

## Regenerate

Run on macOS with Xcode installed and system time zone set to a US time zone (explicit IANA US zones such as `America/Los_Angeles`, `America/New_York`, `America/Chicago`, `America/Denver`, `America/Phoenix`, `America/Anchorage`, or `Pacific/Honolulu`; non-US zones including `America/Sao_Paulo` are refused):

```bash
cd ventures/glp1/app
pnpm native:sync && pnpm store:shots
```

Do not set `VITE_COUNT_URL` when generating screenshots for the free test build. To override the simulator name, set `IOS_STORE_SIMULATOR` (defaults to `iPhone 17 Pro Max`); only an available iPhone simulator whose native screen size is `1320 × 2868` is accepted, and any other simulator is refused before changing any setting. The script temporarily switches the target simulator to `en_US` / 12-hour clock, light appearance, and the `9:41` status bar, then restores its locale, appearance, status bar, and power state on exit (including on failure).
