const defaultStore = {
  products: [
    {
      code: "regional-slot",
      name: "Regional Slot Demo",
      description:
        "A safe learning SKU used to demonstrate upstream pricing, custom sell pricing, and a provider polling lifecycle.",
      enabled: true
    }
  ],
  countries: [
    {
      code: "CL",
      name: "Chile",
      enabled: true,
      mockUpstreamCost: 0.013,
      sellPrice: 0.33,
      leadTimeSec: 18,
      failureRate: 0.12,
      providerCountryCode: "151"
    },
    {
      code: "TH",
      name: "Thailand",
      enabled: true,
      mockUpstreamCost: 0.013,
      sellPrice: 0.29,
      leadTimeSec: 12,
      failureRate: 0.09,
      providerCountryCode: "52"
    },
    {
      code: "ID",
      name: "Indonesia",
      enabled: false,
      mockUpstreamCost: 0.013,
      sellPrice: 0.27,
      leadTimeSec: 14,
      failureRate: 0.08,
      providerCountryCode: "6"
    },
    {
      code: "BR",
      name: "Brazil",
      enabled: true,
      mockUpstreamCost: 0.013,
      sellPrice: 0.45,
      leadTimeSec: 20,
      failureRate: 0.15,
      providerCountryCode: "73"
    },
    {
      code: "EE",
      name: "Estonia",
      enabled: true,
      mockUpstreamCost: 0.013,
      sellPrice: 0.33,
      leadTimeSec: 12,
      failureRate: 0.08,
      providerCountryCode: "34"
    },
    {
      code: "DE",
      name: "Germany",
      enabled: true,
      mockUpstreamCost: 0.013,
      sellPrice: 0.39,
      leadTimeSec: 12,
      failureRate: 0.08,
      providerCountryCode: "43"
    },
    {
      code: "CO",
      name: "Colombia",
      enabled: true,
      mockUpstreamCost: 0.013,
      sellPrice: 0.35,
      leadTimeSec: 12,
      failureRate: 0.08,
      providerCountryCode: "33"
    },
    {
      code: "PT",
      name: "Portugal",
      enabled: true,
      mockUpstreamCost: 0.013,
      sellPrice: 0.37,
      leadTimeSec: 12,
      failureRate: 0.08,
      providerCountryCode: "117"
    },
    {
      code: "AT",
      name: "Austria",
      enabled: true,
      mockUpstreamCost: 0.013,
      sellPrice: 0.37,
      leadTimeSec: 12,
      failureRate: 0.08,
      providerCountryCode: "50"
    },
    {
      code: "AU",
      name: "Australia",
      enabled: false,
      mockUpstreamCost: 0.013,
      sellPrice: 0.43,
      leadTimeSec: 12,
      failureRate: 0.08,
      providerCountryCode: "175"
    }
  ],
  priceRules: [
    {
      countryCode: "CL",
      productCode: "regional-slot",
      pricingMode: "fixed",
      fixedPrice: 0.33,
      markupAmount: 0.1,
      markupRate: 1.8,
      minPrice: 0.2,
      enabled: true
    },
    {
      countryCode: "TH",
      productCode: "regional-slot",
      pricingMode: "fixed",
      fixedPrice: 0.29,
      markupAmount: 0.1,
      markupRate: 1.7,
      minPrice: 0.2,
      enabled: true
    },
    {
      countryCode: "ID",
      productCode: "regional-slot",
      pricingMode: "fixed",
      fixedPrice: 0.27,
      markupAmount: 0.1,
      markupRate: 1.7,
      minPrice: 0.2,
      enabled: true
    },
    {
      countryCode: "BR",
      productCode: "regional-slot",
      pricingMode: "fixed",
      fixedPrice: 0.45,
      markupAmount: 0.15,
      markupRate: 2.1,
      minPrice: 0.3,
      enabled: true
    }
  ],
  cards: [],
  orders: [],
  syncLogs: []
};

module.exports = {
  defaultStore
};
