# Third-party software

The engine's own code is under the MIT licence (`LICENSE`). `pnpm install` adds the packages below to `node_modules/`. They are not copied into this repository.
The list is the lockfile (`pnpm-lock.yaml`) read with `pnpm licenses list`; a test fails when a package is in the lockfile and not here.

| Package | Version | Licence | Source |
| --- | --- | --- | --- |
| yaml | 2.9.1 | ISC | https://eemeli.org/yaml/ |

## Not included, not required

- **Node.js** runs the engine (22.16 or newer). It is not bundled.
- **Ollama** and the **`bge-m3`** embedding model are optional and give search by meaning. Nothing here downloads them: you install Ollama and pull the model yourself (about 1.2 GB), and the model has its own licence, which you accept when you pull it. Without them, search matches words only.
