exports.activate = () => { setTimeout(() => require("./suite.js").run().catch(() => {}), 300); };
