export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") {
    return;
  }
  if (process.env.NEXT_PHASE === "phase-production-build") {
    return;
  }
  if (process.env.NODE_ENV === "test" || Boolean(process.env.VITEST)) {
    return;
  }

  const [{ logger }, { enforceStartupSecurityConfigOrExit }, { startSyncScheduler }, { isDemoMode }] =
    await Promise.all([
      import("@/lib/logger"),
      import("@/lib/security/runtime-config"),
      import("@/lib/mail/sync-scheduler"),
      import("@/lib/demo-mode"),
    ]);

  const config = enforceStartupSecurityConfigOrExit();
  if (config.mode === "online") {
    logger.info("Maildock online mode security configuration validated", {
      publicOrigin: config.publicOrigin.origin,
      trustProxy: config.trustProxy,
      authUsername: config.authUsername,
    });
  }

  if (process.env.MAILDOCK_DISABLE_SCHEDULER !== "1" && !isDemoMode()) {
    startSyncScheduler();
  }
}
