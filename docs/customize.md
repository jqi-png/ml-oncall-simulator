# Customizing

- **Your data:** put files in `mount/<feed>/`, or use Mount a folder / drag and drop on the DATA deck. Parsed in the browser, never uploaded.
- **Fleet size:** header switch (1,024 or 4 nodes).
- **New SRE scenario:** add an entry to `SC` in `index.html` (`name`, `page`, `setup`, `tick`, `fixed`, `v` verdicts, `root`, `ideal`) and an `<option>` in the picker. Copy a similar one. Other decks: `SC` in `ml/`, `net/`, `data/sim.js`.
- **New agent rule:** a module in `agents/` using `Agents.register` (`observe`, `decide`, `apply`, `verify`); see `agents/runtime.js`.
- **New data source:** `data/sim.js`; parsing in `data/formats.js`.

Keep added names fictional or your own.
