const fs = require("fs");
const os = require("os");
const path = require("path");

const { defaultStore } = require("./constants");

const rootDir = path.join(__dirname, "..");
const dataDir = path.join(rootDir, "data");
const storeFile = path.join(dataDir, "store.json");
const initialStoreFile = path.join(dataDir, "initial-store.json");
let storeMutationQueue = Promise.resolve();

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function ensureDataFiles() {
  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
  }

  if (!fs.existsSync(storeFile)) {
    fs.writeFileSync(storeFile, JSON.stringify(defaultStore, null, 2));
  }

  if (!fs.existsSync(initialStoreFile)) {
    fs.writeFileSync(initialStoreFile, JSON.stringify(defaultStore, null, 2));
  }
}

function loadStore() {
  ensureDataFiles();

  try {
    const parsed = JSON.parse(fs.readFileSync(storeFile, "utf8"));
    return {
      products: Array.isArray(parsed.products) ? parsed.products : clone(defaultStore.products),
      countries: Array.isArray(parsed.countries) ? parsed.countries : clone(defaultStore.countries),
      priceRules: Array.isArray(parsed.priceRules) ? parsed.priceRules : clone(defaultStore.priceRules),
      cards: Array.isArray(parsed.cards) ? parsed.cards : clone(defaultStore.cards),
      orders: Array.isArray(parsed.orders) ? parsed.orders : [],
      syncLogs: Array.isArray(parsed.syncLogs) ? parsed.syncLogs : []
    };
  } catch (error) {
    return clone(defaultStore);
  }
}

function saveStore(store) {
  ensureDataFiles();
  const tempFile = path.join(
    dataDir,
    `.store-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}.tmp`
  );
  fs.writeFileSync(tempFile, JSON.stringify(store, null, 2));
  fs.renameSync(tempFile, storeFile);
}

function resetStore() {
  ensureDataFiles();
  const seed = fs.existsSync(initialStoreFile)
    ? JSON.parse(fs.readFileSync(initialStoreFile, "utf8"))
    : clone(defaultStore);
  saveStore(seed);
  return seed;
}

function withStoreLock(task) {
  const runTask = async () => task();
  const nextTask = storeMutationQueue.then(runTask, runTask);
  storeMutationQueue = nextTask.catch(() => {});
  return nextTask;
}

module.exports = {
  clone,
  ensureDataFiles,
  loadStore,
  saveStore,
  resetStore,
  withStoreLock
};
