export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") {
    return;
  }
  if (process.env.NEXT_PHASE === "phase-production-build") {
    return;
  }

  const [{ logger }, { getRuntimeSecurityConfig }] = await Promise.all([
    import("@/lib/logger"),
    import("@/lib/security/runtime-config"),
  ]);

  const config = getRuntimeSecurityConfig();
  if (config.mode === "online") {
    logger.info("Maildock online mode security configuration validated", {
      publicOrigin: config.publicOrigin.origin,
      trustProxy: config.trustProxy,
      authUsername: config.authUsername,
    });
  }
}
