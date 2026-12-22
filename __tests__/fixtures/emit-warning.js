// Loaded with NODE_OPTIONS=--require: a process warning, as a deprecated API would cause.
setTimeout(() => process.emitWarning('old thing', 'DeprecationWarning'), 200);
