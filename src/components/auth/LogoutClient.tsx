"use client";

import { Button } from "@mui/material";
import Link from "next/link";
import { signOut } from "@/lib/auth/client";
import { forgetDevice } from "@/lib/companion/device";
import { useEffect } from "react";

export default function LogoutClient() {
    useEffect(() => {
        // The offline data goes first, so it is gone even without a connection. Afterwards again, because another
        // open tab may have loaded it in between.
        void forgetDevice().then(() => signOut()).catch(error => console.error("Sign-out failed:", error)).finally(forgetDevice);
    }, []);

    return (
        <>
            <h1 className="text-2xl font-bold mb-4">You have been logged out.</h1>
            <p className="text-[var(--mute)]">Thank you for using our service!</p>
            <Link href="/" className="text-blue-500 hover:underline">
                <Button variant="contained" color="primary" className="mt-4">
                    Go back to homepage
                </Button>
            </Link>
        </>
    );
}