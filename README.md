# Dinero Web Miner

Mine a block on a **local test chain** in a web browser. This developer preview connects a WebAssembly client to a real Dinero Stratum V2 pool and node on your computer. It cannot earn or send real DIN.

The page offers a disposable reward address. Desktops reporting at least four logical processors default to two threads. Phones, tablets, smaller devices and browsers without a CPU hint default to one. You can select one or two before starting. Both workers use one connection to the pool and the same reward address.

## Choose a session

- **Foreground only** is the default. It lasts up to one minute and stops when the tab loses focus or becomes hidden. Phones, tablets and unrecognized browsers only get this mode.
- **Background** is optional on desktop. Choose **5, 15 or 30 minutes** or **1 hour** under **Session**, confirm permission and press **Start background mining**. Keep the tab open. The countdown starts when you press Start and includes time in the foreground. Switching tabs never adds time. Check the tab title for time remaining.

Return to the tab and press **Stop mining** to finish early. Closing or reloading the tab, losing the pool connection or a browser freeze also ends the session. Browsers can [slow or suspend hidden tabs](https://developer.chrome.com/docs/web-platform/page-lifecycle-api). The duration is a maximum. Every session ends with the foreground default and permission unchecked. Mining never restarts automatically.

## Try it locally

Use a trusted development machine with Node.js 22 or later, Git, stable Rust, and two compatible executables. The tested sources are [Dinero Core](https://github.com/DineroLabs/dinero-v8/tree/02e4ac332cb72dc8e5bda48bdf80154e0bb4c01d) and [Dinero SV2](https://github.com/DineroLabs/dinero-sv2/tree/dcf251d0bc0858dd73b38a7e1e1d578437e392ee). Use an SV2 build with job-height negotiation. The Core daemon must support regtest, the test activation override, wallet creation and block generation.

```sh
git clone https://github.com/DineroLabs/dinero-web-miner.git
cd dinero-web-miner
rustup target add wasm32-unknown-unknown
cargo install wasm-bindgen-cli --version 0.2.117 --locked
npm ci --ignore-scripts
npm run build
npm test
```

For an example pool build, use a sibling checkout.

```sh
git clone https://github.com/DineroLabs/dinero-sv2.git ../dinero-sv2-lab
git -C ../dinero-sv2-lab checkout --detach dcf251d0bc0858dd73b38a7e1e1d578437e392ee
cargo build --locked --manifest-path ../dinero-sv2-lab/Cargo.toml -p dinero-sv2-pool --bin dinero-sv2-pool
export SV2_POOL_BIN="$PWD/../dinero-sv2-lab/target/debug/dinero-sv2-pool"
export DINEROD_BIN="/absolute/path/to/your/regtest-capable/dinerod"
npm start
```

On a prepared Mac, double-click **Preview.command** instead of running `npm start`. It opens the local page in your default browser. The launcher reads the two environment variables above or uses trusted local binaries named `output/bin/dinerod` and `output/bin/dinero-sv2-pool`. No binaries are included in Git. To verify the launcher without opening a browser run `./Preview.command --no-open`.

When using `npm start`, open the loopback URL printed in the terminal. Choose **Use test address**, select a power level, check the permission box and start. Ctrl-C shuts down the lab and removes its temporary chain, test wallet, pool identity and share journal. A fresh run creates new ones. Do not expose this development server to a network.

The launcher prepares 25 local regtest blocks as in the [SV2 shared split test](https://github.com/DineroLabs/dinero-sv2/blob/dcf251d0bc0858dd73b38a7e1e1d578437e392ee/crates/dinero-sv2-pool/tests/shared_split_e2e.rs). Opening the page starts no browser work. The launcher chooses ephemeral loopback ports. There is no option to supply a remote server, RPC method or pool port to the page.

## What to look for

- **Address** accepts a checksummed `rdin1p…` test destination. A Standard `din1p…` address can be checked locally but cannot start mining. Never enter seed words or private keys.
- **Hashrate** measures attempts per elapsed second over up to five seconds, including time waiting for jobs. Light and Balanced target about 25% and 50% of **each** worker’s time. With two workers on Light, the combined target is roughly half of one logical processor over time. Browser scheduling, energy management and available work affect the actual total.
- **Accepted** counts matching pool acknowledgements. A share is a record of work. A block’s payout list is prepared before the work on that block.
- **Latest test payment** shows the most recent matching coinbase output observed during the session. The test page samples the chain tip while visible. It can miss blocks, and the display does not establish maturity or spendable funds. The test pool uses a 10% fee. Results on this intentionally easy chain cannot predict real payouts.

## Reproduce the payout test

With the same binaries configured, `npm run test:regtest` explicitly starts an isolated local integration run. It uses the compiled browser module and a fresh pool, submits three test shares and reads the actual coinbase outputs from blocks 26–28. Two equal contributors should receive 45 test DIN each and the pool 10 test DIN in block 28. The normal `npm test` only runs offline unit tests.

To reproduce the 21-contributor case run `npm run test:regtest -- --capacity`. At height 67 the fixture checks that the 20 higher-weight addresses all receive outputs and that the last, lower-weight contributor has an accepted share but no output.

See the [product and rollout plan](PLAN.md) for the wallet experience, payout limits, deployment boundaries and remaining work. Code is available under the [MIT license](LICENSE).
