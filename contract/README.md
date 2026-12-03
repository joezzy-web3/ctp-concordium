# ctp_escrow: Clear to Pay escrow contract

Status: **live on Concordium testnet** at `<13216,0>`, module `fd21acb9…64e0` (v9), **[Verified on CCDExplorer](https://ccdexplorer.io/testnet/module/fd21acb9c6b8df3ec328a95435f75b6b0b7750db13acbc24466dfb0245c764e0)**. 26 rule tests and 74 end-to-end tests against the compiled module pass in CI.

Rules and roles: see [DESIGN.md](DESIGN.md).

```bash
cargo test --lib                       # 26 rule tests, run natively
rustup target add wasm32v1-none        # once
cargo install --locked cargo-concordium  # once
cargo concordium build --schema-embed --out ctp_escrow.wasm.v1
cargo test --test escrow               # 80 end-to-end tests against the compiled module
```

## Reproducible, verifiable build

`Cargo.lock` pins every crate and `rust-toolchain.toml` pins the compiler. The module we deploy is the **verifiable build** CI makes in Concordium's own build image, so anyone can check that the code in this repo is the code on-chain:

```bash
cargo concordium build --verifiable --out dist/ctp_escrow.wasm.v1   # needs Docker
sha256sum dist/ctp_escrow.wasm.v1
cargo concordium verify-build --module dist/ctp_escrow.wasm.v1 --source dist/ctp_escrow.wasm.v1.tar   # rebuilds from the packaged source and compares
```

CI (`.github/workflows/test.yml`, job "Escrow contract") does all three on every push and publishes `ctp_escrow.wasm.v1` and its source archive as the artifact `ctp_escrow-verifiable`.

The verifiable build embeds a fingerprint of the packaged `contract/` sources, so any change in that folder (even a README edit) gives a new module hash. The hash that matters is the one of the deployed module; it is recorded here at deployment, with the commit it was built from.

## Deployed

| | |
|---|---|
| Contract | `<13216,0>` on Concordium testnet (v9; v8 was `<13161,0>`, v7 `<13155,0>`) |
| Module | `fd21acb9c6b8df3ec328a95435f75b6b0b7750db13acbc24466dfb0245c764e0`: the verifiable build `a305a0c7…7592f` with the link to its source archive embedded ([publish-module run](https://github.com/joezzy-web3/ctp-concordium/actions/runs/47069952199), source in release [`escrow-v9-src1`](https://github.com/joezzy-web3/ctp-concordium/releases/tag/escrow-v9-src1)) |
| Verification | CCDExplorer rebuilds the source and shows **Verified: source and module match** |
