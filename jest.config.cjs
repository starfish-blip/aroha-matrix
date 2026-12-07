module.exports = {
  testEnvironment: "jsdom",
  setupFilesAfterEnv: ["<rootDir>/tests/jest.setup.js"],
  testMatch: ["<rootDir>/tests/**/*.test.js"],
  testPathIgnorePatterns: [
    "/node_modules/",
    "/.vercel/",
    "/_backups/"
  ],
  modulePathIgnorePatterns: [
    "<rootDir>/.vercel/",
    "<rootDir>/_backups/"
  ]
};