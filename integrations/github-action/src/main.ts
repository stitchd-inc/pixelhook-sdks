import { DefaultArtifactClient } from "@actions/artifact";
import * as github from "@actions/github";
import { defaultClient, run } from "./run.js";

await run({
  context: github.context,
  createClient: defaultClient,
  uploadArtifact: (name, files, rootDir) => new DefaultArtifactClient().uploadArtifact(name, files, rootDir),
  getOctokit: (token) => github.getOctokit(token),
});
