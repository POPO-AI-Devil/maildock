export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") {
    return;
  }
  if (process.env.NEXT_PHASE === "phase-production-build") {
    return;
  }

  const [{ logger }, { enforceStartupSecurityConfigOrExit }] = await Promise.all([
    import("@/lib/logger"),
    import("@/lib/security/runtime-config"),
  ]);

  const config = enforceStartupSecurityConfigOrExit();
  if (config.mode === "online") {
    logger.info("Maildock online mode security configuration validated", {
      publicOrigin: config.publicOrigin.origin,
      trustProxy: config.trustProxy,
      authUsername: config.authUsername,
    });
  }
}
