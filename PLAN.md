# From a test block to a public trial

## Goal

Let someone try shared mining in one open tab, understand where their work goes, and stop at any time. A useful first session ends with an accurately reported pool acknowledgement. A payment may never occur. Never advertise an expected income or turn a test-chain amount into an earnings estimate.

## Proposed experience

1. **Choose the experience.** A disposable tutorial teaches work, shares and blocks. Real mining would be a separate, deliberate choice after the gates below. Start on desktop. People who want sustained performance can use the [native miner](https://github.com/DineroLabs/dinero-sv2).
2. **Choose a destination.** In DineroDPI, choose Receive → Standard and copy the full `din1p…` address. A compatible desktop wallet also works. No account, pairing, recovery phrase or wallet permission is necessary. Address validation checks network, case, checksum, witness version and program length. It cannot establish ownership. Compare the entire address in both places. Shielded and other unsupported destinations must fail clearly.
3. **Review before starting.** Display the pool identity, fee, current payout rules and capacity, complete destination and a clear warning about energy, heat and battery use. Explain that the pool sees the payout script and a real reward is public on chain. Keep the address out of URLs, analytics, saved settings and crash reports. Never read the clipboard automatically.
4. **Give consent for this session.** Default to Light with two workers on a desktop reporting at least four logical processors. Use one on mobile, smaller or unknown devices. Show the thread control before consent and offer an obvious Stop button. Changing the address, CPU setting or session length clears consent. The default one-minute session stops on loss of focus. On desktop only, users can opt into 5, 15, 30 or 60 minutes of mining with the tab open in the background. The timer starts on the first click of Start. Never resume an ended session automatically.
5. **Report evidence.** Show device hashrate, accepted and rejected shares, eligibility for future outputs when known, a specific block payment if observed and maturity only when independently checked. Leave unknown states explicit. A share may count even if its acknowledgement was lost. Do not resubmit it blindly.

## Session limits

The page and workers share a fixed deadline. They use elapsed time and wall time so a clock change or sleep cannot extend the original session. The local relay independently enforces a time limit starting on connection. The regular WebSocket handshake allows one minute. Longer sessions must negotiate one of the four supported durations. Browser hints help decide which controls to show. They cannot authenticate a user or reliably identify every device.

A background session may end early. Browsers [throttle timers in hidden pages](https://developer.mozilla.org/en-US/docs/Web/API/Page_Visibility_API) and [can freeze or discard tabs](https://developer.chrome.com/docs/web-platform/page-lifecycle-api). The miner respects those limits. It has no service worker or wake lock. The tab title shows the countdown while running. The page skips payment lookups while hidden, so the last observed payment may lag behind the share count.

## Payout feasibility comes first

The pool uses recent weighted shares (PPLNS). The [split calculation](https://github.com/DineroLabs/dinero-sv2/blob/dcf251d0bc0858dd73b38a7e1e1d578437e392ee/crates/dinero-sv2-pool/src/split.rs) ranks addresses by total weight and limits contributor outputs. The [binary defaults](https://github.com/DineroLabs/dinero-sv2/blob/dcf251d0bc0858dd73b38a7e1e1d578437e392ee/crates/dinero-sv2-pool/src/main.rs#L258-L270) are 20 contributors plus the fee output and a minimum of 10,000 una per contributor. Confirm the operator's actual settings at launch. A share can age out without an output. Slower participants could consistently fall below the cutoff when competing with native miners.

The local 21-contributor test reproduces this cutoff with a two-to-one difference in work. Twenty addresses each have two accepted shares and a final address has one. Block 67 includes all twenty higher-weight addresses and omits the smaller contributor. This proves that exclusion is possible. It says nothing about how often it happens on a real pool.

Before real work, replay a realistic mix of browser, CPU and GPU speeds in a private test pool. Compare time to first accepted share, missed eligibility, time without jobs, and payout coverage by speed. Include more distinct addresses than the output limit. Keep normal share weights. Never count a low-difficulty browser share as equivalent to a larger contribution.

If small contributors are routinely excluded, keep the tutorial available. Evaluate a separate, capacity-limited pool with its own clearly disclosed block frequency. Separating miners also reduces how often a smaller pool finds blocks. Never silently aggregate rewards into a website-controlled wallet.

## Deployment boundaries

The preview runs one or two Web Workers with Rust compiled to WebAssembly. A single pool session assigns alternating nonces to two workers, verifies the first submitted result, discards stale results and counts each server acknowledgement once. It uses the same header builder and message codec as the native miner. A normal web page needs a [WebSocket bridge](https://websockets.spec.whatwg.org/#the-websocket-interface) to reach a TCP pool. The local bridge converts one framed packet at a time. The browser checks the disposable test pool key before sending the payout script over Noise. The launcher provides both the page and that key, so this authenticates the local session only. The server reads a disposable RPC cookie inside the test fixture. No browser endpoint accepts RPC requests.

A later pilot would need a separately reviewed HTTPS site and WSS relay with one fixed pool destination. Do not deploy the development launcher. Keep the live node credentials, test wallet, daemon controls and public relay separate. Pin the expected pool identity in a reviewed client release, govern key rotation and verify software delivery independently. A compromised web origin could replace both code and a key served by that origin. Serve dedicated first-party assets with a restrictive content policy. Use explicit [origin checks, message caps, rate and connection limits](https://cheatsheetseries.owasp.org/cheatsheets/WebSocket_Security_Cheat_Sheet.html). Monitor aggregate health without recording reward addresses.

Keep mining outside the mobile wallet and its embedded views. Check [Apple's review rules](https://developer.apple.com/app-store/review/guidelines/#cryptocurrencies) and [Google Play's blockchain policy](https://support.google.com/googleplay/android-developer/answer/13607354) before considering any integration. A later QR scanner should operate locally on request and show the full decoded address. Reading a QR code must never start work.

## Gates before a public pilot

- Exercise two or more independent browser clients, pool restarts, stale work, retargeting, disconnected sessions, wrong identity and payout limits. Verify on-chain amounts after template refresh, chain changes and maturity. Test the active and next consensus profiles. Regtest uses a deliberately easy fixed target and waits for a new job after each accepted submission. A production worker must only retire work on the correct events.
- Test switching tabs and losing focus in both modes on every supported browser. Verify that sleep counts toward the deadline and that expiry, freeze, navigation, disconnection and Stop end the session. Check [worker termination](https://developer.mozilla.org/en-US/docs/Web/API/Worker/terminate), socket closure and fresh consent on return. Measure sustained load, UI responsiveness and battery use on physical devices. Screen-size previews cannot measure thermals.
- Review pool and host terms, deployment security, privacy disclosures and consent copy. Exercise the session cap, cooldown and rollback under load. The web service must be independently removable without interrupting native miners.
- Require explicit launch approval. Until then this repository supplies a local regtest experiment only. Website publishing, real mining, real payouts and changes to wallet applications are outside this release.
