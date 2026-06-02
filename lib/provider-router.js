const grizzlyProvider = require("./grizzly-provider");
const mockProvider = require("./mock-provider");

const providersByName = new Map([
  [mockProvider.providerName, mockProvider],
  [grizzlyProvider.providerName, grizzlyProvider]
]);

function getConfiguredProvider() {
  const mode = String(process.env.PROVIDER_MODE || "mock").trim().toLowerCase();
  if (mode === "grizzly") {
    return grizzlyProvider;
  }
  return mockProvider;
}

function getProviderForOrder(order) {
  const provider = providersByName.get(order?.supplier?.providerName);
  return provider || getConfiguredProvider();
}

module.exports = {
  getConfiguredProvider,
  getProviderForOrder
};
