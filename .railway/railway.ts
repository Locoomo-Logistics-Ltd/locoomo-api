import { defineRailway, github, project, service } from "railway/iac";

// Railway Infrastructure as Code for the two API services (replaces
// railway.toml, which Railway stops reading on 2027-01-01).
// This repository owns only these services: the database and its volumes
// are managed elsewhere and are deliberately not listed here.
// See https://docs.railway.com/infrastructure-as-code#multi-repo-projects
export const partial = "locoomo-api";

const api = {
  build: { buildEnvironment: "V3", builder: "DOCKERFILE", dockerfilePath: "Dockerfile" },
  start: "",
  healthcheck: "/health",
  healthcheckTimeout: 300,
  // Migrations run before each deploy (src/database/migrations).
  preDeploy: "npm run migration:run:prod",
  replicas: { sfo: 1 },
} as const;

export default defineRailway(() => {
  const locoomoApiStaging = service("locoomo-api-staging", {
    ...api,
    source: github("Locoomo-Logistics-Ltd/locoomo-api", { branch: "staging", checkSuites: false }),
    networking: { privateNetworkEndpoint: "acceptable-fulfillment" },
  });
  const locoomoApi = service("locoomo-api", {
    ...api,
    source: github("Locoomo-Logistics-Ltd/locoomo-api", { branch: "main", checkSuites: false }),
    domains: [{ domain: "api.locoomo.com", port: 7000 }],
  });

  return project("locoomo-api", {
    variables: { managed: false },
    resources: [locoomoApiStaging, locoomoApi],
  });
});
