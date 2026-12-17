# QRE35 hosted qualification

The consumer enrollment is reviewed in `config/devtool-consumer-qualification.json`.
The independent Devtool adapter is pinned by the workflow to commit
`1f8716b62822cd80c64c089bbad1dc12953bae20`.

On an ordinary push to main with the enrolled workflow and policy unchanged,
the adapter independently checks the exact validation job and its required npm
build/check steps. Pull requests and initial enrollment still use the original
validation path. A subsequent reviewed documentation change exercises activation
without changing the application or build inputs.

The independent observation is not a release approval or physical-device
qualification. Historical artifact availability alone does not permit omission
of required checks. A failed current run cannot be replaced by an earlier pass.
