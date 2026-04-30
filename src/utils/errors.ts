/**
 * soroban-test-utils — Error Types
 */

export class SorobanTestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SorobanTestError";
  }
}

export class DeployError extends SorobanTestError {
  constructor(message: string) {
    super(message);
    this.name = "DeployError";
  }
}

export class InvokeError extends SorobanTestError {
  constructor(message: string) {
    super(message);
    this.name = "InvokeError";
  }
}

export class FundingError extends SorobanTestError {
  constructor(message: string) {
    super(message);
    this.name = "FundingError";
  }
}

export class MockError extends SorobanTestError {
  constructor(message: string) {
    super(message);
    this.name = "MockError";
  }
}

export class AssertionError extends SorobanTestError {
  constructor(message: string) {
    super(message);
    this.name = "AssertionError";
  }
}
