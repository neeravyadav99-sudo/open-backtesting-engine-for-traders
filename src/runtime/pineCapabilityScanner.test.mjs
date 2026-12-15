import { enforceCapabilityProfile, enforceEffectiveRunConfig } from "./pineCapabilityScanner.mjs";
import { analyzePine } from "./strategies.mjs";

async function runTests() {
  console.log("Testing TV_PARITY_SAFE_V1 capability scanner...");

  const validSource = `
//@version=6
strategy("Safe Strat", overlay=true, margin_long=0, margin_short=0)
length = input.int(14, "Length")
s = ta.sma(close, length)
c = ta.crossover(close, s)
if c
    strategy.entry("Long", strategy.long)
`;

  try {
    enforceCapabilityProfile(validSource, analyzePine(validSource), "TV_PARITY_SAFE_V1");
    console.log("✅ Valid source passed");
  } catch (err) {
    console.error("❌ Valid source failed:", err.message);
    process.exitCode = 1;
  }

  const unsupportedHelperSource = `
//@version=6
strategy("Fail Strat", overlay=true)
request.footprint()
`;
  try {
    enforceCapabilityProfile(unsupportedHelperSource, analyzePine(unsupportedHelperSource), "TV_PARITY_SAFE_V1");
    console.error("❌ Unsupported helper source incorrectly passed");
    process.exitCode = 1;
  } catch (err) {
    if (err.message.includes("detected unsupported Pine features: request.footprint")) {
      console.log("✅ Unsupported helper source failed correctly");
    } else {
      console.error("❌ Unsupported helper source failed with wrong error:", err.message);
      process.exitCode = 1;
    }
  }

  const uncertifiedNamespacedSource = `
//@version=6
strategy("Fail Strat", overlay=true)
ta.vwap()
`;
  try {
    enforceCapabilityProfile(uncertifiedNamespacedSource, analyzePine(uncertifiedNamespacedSource), "TV_PARITY_SAFE_V1");
    console.error("❌ Uncertified namespaced source incorrectly passed");
    process.exitCode = 1;
  } catch (err) {
    if (err.message.includes("blocked uncertified function: ta.vwap()")) {
      console.log("✅ Uncertified namespaced source failed correctly");
    } else {
      console.error("❌ Uncertified namespaced source failed with wrong error:", err.message);
      process.exitCode = 1;
    }
  }

  const uncertifiedVariableSource = `
//@version=6
strategy("Fail Strat", overlay=true)
margin = strategy.margin_liquidation_price
`;
  try {
    enforceCapabilityProfile(uncertifiedVariableSource, analyzePine(uncertifiedVariableSource), "TV_PARITY_SAFE_V1");
    console.error("❌ Uncertified variable source incorrectly passed");
    process.exitCode = 1;
  } catch (err) {
    if (err.message.includes("detected unsupported Pine features: strategy.margin_liquidation_price")) {
      console.log("✅ Uncertified variable source failed correctly");
    } else {
      console.error("❌ Uncertified variable source failed with wrong error:", err.message);
      process.exitCode = 1;
    }
  }

  const bypassProbes = [
    {
      name: "calc_on_every_tick rejection",
      source: "//@version=6\nstrategy(\"X\", calc_on_every_tick=true)",
      expectedError: "BLOCKED_CONFIGURATION"
    },
    {
      name: "partial exit rejection",
      source: "//@version=6\nstrategy(\"X\")\nstrategy.exit(\"X\", qty_percent=50)",
      expectedError: "BLOCKED_UNSUPPORTED"
    },
    {
      name: "trailing stop rejection",
      source: "//@version=6\nstrategy(\"X\")\nstrategy.exit(\"X\", trail_points=50)",
      expectedError: "BLOCKED_UNSUPPORTED"
    },
    {
      name: "heikinashi rejection",
      source: "//@version=6\nstrategy(\"X\")\nrequest.security(ticker.heikinashi(syminfo.tickerid), \"D\", close)",
      expectedError: "BLOCKED_UNSUPPORTED"
    },
    {
      name: "cross-symbol rejection",
      source: "//@version=6\nstrategy(\"X\")\nrequest.security(\"AAPL\", \"D\", close)",
      expectedError: "BLOCKED_DATA_CONTRACT"
    },
    {
      name: "opentrades method rejection",
      source: "//@version=6\nstrategy(\"X\")\nx = strategy.opentrades.entry_price(0)",
      expectedError: "BLOCKED_UNSUPPORTED"
    },
    {
      name: "closedtrades method rejection",
      source: "//@version=6\nstrategy(\"X\")\nx = strategy.closedtrades.exit_price(0)",
      expectedError: "BLOCKED_UNSUPPORTED"
    },
    {
      name: "bare opentrades count rejection",
      source: "//@version=6\nstrategy(\"X\")\nif strategy.opentrades > 0\n    strategy.close(\"L\")",
      expectedError: "BLOCKED_UNSUPPORTED"
    },
    {
      name: "bare closedtrades count rejection",
      source: "//@version=6\nstrategy(\"X\")\nif strategy.closedtrades > 0\n    strategy.close(\"L\")",
      expectedError: "BLOCKED_UNSUPPORTED"
    }
  ];

  for (const t of bypassProbes) {
    try {
      enforceCapabilityProfile(t.source, analyzePine(t.source), "TV_PARITY_SAFE_V1");
      console.error("❌ " + t.name + " incorrectly passed");
      process.exitCode = 1;
    } catch (err) {
      if (err.message.includes(t.expectedError)) {
        console.log("✅ " + t.name + " failed correctly");
      } else {
        console.error("❌ " + t.name + " failed with wrong error:", err.message);
        process.exitCode = 1;
      }
    }
  }

  // Quantity Step enforcement tests
  const testRunConfig = { certificationProfile: "TV_PARITY_SAFE_V1", certificationStatus: "TV_PARITY_SAFE", marginMode: "off" };
  const mockPineSettings = { commissionRate: 0.1, slippageTicks: 0, marginLongPct: 0, marginShortPct: 0 };
  
  const qtyStepTests = [
    { name: "omitted quantityStep", config: { processOrdersOnClose: false, calcOnOrderFills: false, pyramiding: 0, marketOrderFill: "next_open", commissionRate: 0.1, slippageTicks: 0, marginSimulationEnabled: false, marginLongPct: 0, marginShortPct: 0, tickSize: 0.01 }, expectsThrow: true },
    { name: "quantityStep=0", config: { processOrdersOnClose: false, calcOnOrderFills: false, pyramiding: 0, marketOrderFill: "next_open", commissionRate: 0.1, slippageTicks: 0, marginSimulationEnabled: false, marginLongPct: 0, marginShortPct: 0, tickSize: 0.01, quantityStep: 0 }, expectsThrow: true },
    { name: "quantityStep=-1", config: { processOrdersOnClose: false, calcOnOrderFills: false, pyramiding: 0, marketOrderFill: "next_open", commissionRate: 0.1, slippageTicks: 0, marginSimulationEnabled: false, marginLongPct: 0, marginShortPct: 0, tickSize: 0.01, quantityStep: -1 }, expectsThrow: true },
    { name: "positive quantityStep passes", config: { processOrdersOnClose: false, calcOnOrderFills: false, pyramiding: 0, marketOrderFill: "next_open", commissionRate: 0.1, slippageTicks: 0, marginSimulationEnabled: false, marginLongPct: 0, marginShortPct: 0, tickSize: 0.01, quantityStep: 0.00001 }, expectsThrow: false }
  ];

  for (const t of qtyStepTests) {
    let threw = false;
    try {
      enforceEffectiveRunConfig(testRunConfig, t.config, mockPineSettings);
    } catch(err) {
       threw = true;
       if (!err.message.includes("valid positive quantityStep")) {
          console.error("❌ " + t.name + " failed with wrong error:", err.message);
          process.exitCode = 1;
       }
    }
    if (threw !== t.expectsThrow) {
      console.error(`❌ ${t.name} failed: expected throw=${t.expectsThrow}, got=${threw}`);
      process.exitCode = 1;
    } else {
      console.log(`✅ ${t.name} passed`);
    }
  }

  const missingMargins = `//@version=6\nstrategy("Missing margins")\nstrategy.entry("L", strategy.long)`;
  assertBlocked(
    () => enforceCapabilityProfile(missingMargins, analyzePine(missingMargins), "TV_PARITY_SAFE_V1"),
    "requires strategy() to declare margin_long=0 and margin_short=0",
    "missing margin declaration",
  );

  const nonZeroMargins = `//@version=6\nstrategy("Nonzero margins", margin_long=100, margin_short=100)\nstrategy.entry("L", strategy.long)`;
  assertBlocked(
    () => enforceCapabilityProfile(nonZeroMargins, analyzePine(nonZeroMargins), "TV_PARITY_SAFE_V1"),
    "requires strategy() to declare margin_long=0 and margin_short=0",
    "nonzero margins",
  );

  const validConfig = qtyStepTests.at(-1).config;
  assertBlocked(
    () => enforceEffectiveRunConfig({ ...testRunConfig, requiredWarmupBars: 20, strictWarmupValidation: false }, validConfig, mockPineSettings),
    "requires strictWarmupValidation=true",
    "disabled strict warm-up",
  );
  enforceEffectiveRunConfig(
    { ...testRunConfig, requiredWarmupBars: 20, strictWarmupValidation: true },
    validConfig,
    mockPineSettings,
  );
  console.log("âœ… strict warm-up enabled passed");
}

function assertBlocked(fn, expected, name) {
  try {
    fn();
    console.error(`âŒ ${name} incorrectly passed`);
    process.exitCode = 1;
  } catch (error) {
    if (!error.message.includes(expected)) {
      console.error(`âŒ ${name} failed with wrong error:`, error.message);
      process.exitCode = 1;
    } else {
      console.log(`âœ… ${name} failed correctly`);
    }
  }
}

runTests();
