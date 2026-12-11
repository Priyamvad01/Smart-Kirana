import assert from "node:assert/strict";
import test from "node:test";

import { CommonActions, StackRouter, TabActions, TabRouter } from "@react-navigation/routers";

import { resolveInitialRoleFlow } from "../src/navigation/types.ts";

test("resolveInitialRoleFlow maps unauthenticated and role states cleanly", () => {
  assert.equal(resolveInitialRoleFlow(null), "AuthFlow");
  assert.equal(resolveInitialRoleFlow("CUSTOMER"), "CustomerFlow");
  assert.equal(resolveInitialRoleFlow("SHOPKEEPER"), "ShopkeeperFlow");
});

test("RootStack starts at Launch and transitions forward and back across Auth, Customer, and Shopkeeper flows", () => {
  const router = StackRouter({
    initialRouteName: "Launch",
    screens: {
      Launch: {},
      AuthFlow: {},
      CustomerFlow: {},
      ShopkeeperFlow: {},
    },
  });

  const options = {
    routeNames: ["Launch", "AuthFlow", "CustomerFlow", "ShopkeeperFlow"],
    routeParamList: {
      Launch: undefined,
      AuthFlow: undefined,
      CustomerFlow: undefined,
      ShopkeeperFlow: undefined,
    },
    routeGetIdList: {},
  };

  let state = router.getInitialState(options);
  assert.equal(state.routes.length, 1);
  assert.equal(state.routes[0]?.name, "Launch");

  for (const flow of ["AuthFlow", "CustomerFlow", "ShopkeeperFlow"]) {
    const pushed = router.getStateForAction(state, CommonActions.navigate(flow), options);
    assert.ok(pushed);
    assert.equal(pushed.routes.length, 2);
    assert.equal(pushed.routes[1]?.name, flow);

    const popped = router.getStateForAction(pushed, CommonActions.goBack(), options);
    assert.ok(popped);
    assert.equal(popped.routes.length, 1);
    assert.equal(popped.routes[0]?.name, "Launch");
  }
});

test("AuthStack supports forward typed parameter navigation and back navigation", () => {
  const router = StackRouter({
    initialRouteName: "AuthEntry",
    screens: {
      AuthEntry: {},
      AuthFlowDetail: {},
    },
  });

  const options = {
    routeNames: ["AuthEntry", "AuthFlowDetail"],
    routeParamList: {
      AuthEntry: undefined,
      AuthFlowDetail: undefined,
    },
    routeGetIdList: {},
  };

  const initial = router.getInitialState(options);
  assert.equal(initial.routes[0]?.name, "AuthEntry");

  const next = router.getStateForAction(
    initial,
    CommonActions.navigate("AuthFlowDetail", { targetStep: "login" }),
    options,
  );
  assert.ok(next);
  assert.equal(next.routes.length, 2);
  assert.deepEqual(next.routes[1]?.params, { targetStep: "login" });

  const back = router.getStateForAction(next, CommonActions.goBack(), options);
  assert.ok(back);
  assert.equal(back.routes.length, 1);
  assert.equal(back.routes[0]?.name, "AuthEntry");
});

test("Customer & Shopkeeper nested TabRouter and StackRouter transitions work cleanly", () => {
  const customerTabs = TabRouter({
    initialRouteName: "CustomerHomePlaceholder",
    screens: {
      CustomerHomePlaceholder: {},
      CustomerCatalogPlaceholder: {},
      CustomerOrdersPlaceholder: {},
    },
  });
  const custTabOptions = {
    routeNames: [
      "CustomerHomePlaceholder",
      "CustomerCatalogPlaceholder",
      "CustomerOrdersPlaceholder",
    ],
    routeParamList: {
      CustomerHomePlaceholder: undefined,
      CustomerCatalogPlaceholder: undefined,
      CustomerOrdersPlaceholder: undefined,
    },
    routeGetIdList: {},
  };

  let custTabState = customerTabs.getInitialState(custTabOptions);
  assert.equal(custTabState.routes[custTabState.index]?.name, "CustomerHomePlaceholder");

  custTabState = customerTabs.getStateForAction(
    custTabState,
    TabActions.jumpTo("CustomerCatalogPlaceholder"),
    custTabOptions,
  );
  assert.ok(custTabState);
  assert.equal(custTabState.routes[custTabState.index]?.name, "CustomerCatalogPlaceholder");

  const shopkeeperTabs = TabRouter({
    initialRouteName: "ShopkeeperOrdersPlaceholder",
    screens: {
      ShopkeeperOrdersPlaceholder: {},
      ShopkeeperBillingPlaceholder: {},
      ShopkeeperStorePlaceholder: {},
    },
  });
  const skTabOptions = {
    routeNames: [
      "ShopkeeperOrdersPlaceholder",
      "ShopkeeperBillingPlaceholder",
      "ShopkeeperStorePlaceholder",
    ],
    routeParamList: {
      ShopkeeperOrdersPlaceholder: undefined,
      ShopkeeperBillingPlaceholder: undefined,
      ShopkeeperStorePlaceholder: undefined,
    },
    routeGetIdList: {},
  };

  let skTabState = shopkeeperTabs.getInitialState(skTabOptions);
  assert.equal(skTabState.routes[skTabState.index]?.name, "ShopkeeperOrdersPlaceholder");

  skTabState = shopkeeperTabs.getStateForAction(
    skTabState,
    TabActions.jumpTo("ShopkeeperBillingPlaceholder"),
    skTabOptions,
  );
  assert.ok(skTabState);
  assert.equal(skTabState.routes[skTabState.index]?.name, "ShopkeeperBillingPlaceholder");
});
