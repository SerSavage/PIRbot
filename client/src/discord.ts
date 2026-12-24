import { DiscordSDK } from "@discord/embedded-app-sdk";
import { exchangeCode } from "./api";
import type { LaunchContext } from "./types";

export type DiscordSession = {
  sdk: DiscordSDK;
  launch: LaunchContext;
  openExternal: (url: string) => Promise<void>;
};

export async function connectDiscord(clientId: string): Promise<DiscordSession> {
  const sdk = new DiscordSDK(clientId);
  await sdk.ready();

  const { code } = await sdk.commands.authorize({
    client_id: clientId,
    response_type: "code",
    state: "",
    prompt: "none",
    scope: ["identify"],
  });

  const accessToken = await exchangeCode(code);
  const auth = await sdk.commands.authenticate({ access_token: accessToken });
  if (!auth) {
    throw new Error("Discord authenticate command failed");
  }

  const launch: LaunchContext = {
    inDiscord: true,
    guildId: sdk.guildId,
    channelId: sdk.channelId,
    instanceId: sdk.instanceId,
    platform: sdk.platform,
  };

  try {
    await sdk.subscribe("ACTIVITY_LAYOUT_MODE_UPDATE", (update: { layout_mode: number }) => {
      document.documentElement.dataset.layoutMode = String(update.layout_mode);
    });
  } catch {
    // Layout events are optional for this read-only Activity.
  }

  return {
    sdk,
    launch,
    openExternal: async (url: string) => {
      await sdk.commands.openExternalLink({ url });
    },
  };
}
