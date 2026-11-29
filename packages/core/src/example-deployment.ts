export const EXAMPLE_REQUEST_CHANNEL = "example_deployment_request";
export const EXAMPLE_REPLY_CHANNEL = "example_deployment_reply";
export const EXAMPLE_TITLE = "Welcome to nginx!";

export type ExampleRequest = {
  id: string;
  organizationId: string;
  deploymentId?: string;
};

export type ExampleReply = {
  id: string;
  error?: string;
  title?: typeof EXAMPLE_TITLE;
};
