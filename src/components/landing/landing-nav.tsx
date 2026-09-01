"use client";

import Link from "next/link";
import { Suspense } from "react";
import { useAuth, useAuthHint } from "@/components/auth-provider";
import { UserMenu } from "@/components/user-menu";
import { Logo } from "@/components/logo";
import { SignupLink } from "./signup-link";
import styles from "./landing.module.css";

function NavContent() {
  const { user, loading } = useAuth();
  const authHint = useAuthHint();

  return (
    <nav className={styles.nav}>
      <div className={styles["nav-inner"]}>
        <Link className={styles.logo} href="/">
          <Logo />
        </Link>
        <div className={styles["nav-links"]}>
          <a href="#features">Features</a>
          <a href="#benefits">Why it works</a>
          <a href="#pricing">Pricing</a>
        </div>
        <div className={styles["nav-actions"]}>
          {user ? (
            <UserMenu />
          ) : loading && authHint ? (
            <div className={styles["nav-avatar-placeholder"]} aria-hidden="true" />
          ) : (
            <>
              <Link href="/login" className={`${styles.btn} ${styles["btn-ghost"]}`}>
                Sign In
              </Link>
              <SignupLink location="nav" className={`${styles.btn} ${styles["btn-primary"]}`}>
                Sign Up Free
              </SignupLink>
            </>
          )}
        </div>
      </div>
    </nav>
  );
}

export function LandingNav() {
  return (
    <Suspense>
      <NavContent />
    </Suspense>
  );
}
