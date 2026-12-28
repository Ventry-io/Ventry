"use client";

import type React from "react";
import { useId, useState } from "react";
import { useRouter } from "next/navigation";
import {
    Box,
    Button,
    Checkbox,
    FormControlLabel,
    TextField,
    InputAdornment,
    IconButton,
    CircularProgress,
    Icon
} from "@mui/material";
import { Visibility, VisibilityOff, CheckCircle } from "@mui/icons-material";
import AuthTemplate from "./template";
import { green } from "@mui/material/colors";
import authClient from "@/lib/auth/client";
import LastUsedIndicator from "./LastUsedIndicator";
import { getCallbackPath } from "@/lib/auth/callback";

export type LinkProvider = "google" | "github";

/** linkProvider: after a successful login, link this provider (the "account already exists" flow). */
export default function LoginForm({ callbackUrl, captchaRequired = false, captchaToken = "", resetCaptcha = () => {}, linkProvider }: { callbackUrl?: string; captchaRequired?: boolean; captchaToken?: string; resetCaptcha?: () => void; linkProvider?: LinkProvider }) {
    const [formData, setFormData] = useState({
        email: "",
        password: ""
    });
    const [error, setError] = useState("");
    const [loading, setLoading] = useState(false);
    const [success, setSuccess] = useState(false);
    const [showPassword, setShowPassword] = useState(false);
    // Without it, the browser drops the session cookie when it closes, and so does the installed companion.
    const [rememberMe, setRememberMe] = useState(true);

    const [passwordForgetOpen, setPasswordForgetOpen] = useState(false);
    const handlePasswordForgetClose = () => setPasswordForgetOpen(false);

    const router = useRouter();

    // Linking needs the fresh session, so it only runs after better-auth's own (rate-limited) sign-in succeeded.
    const linkAfterLogin = async () => {
        if (!linkProvider) return false;
        const { error } = await authClient.linkSocial({ provider: linkProvider, callbackURL: getCallbackPath(callbackUrl) });
        if (error) setError(`Signed in, but linking failed: ${error.message ?? "please link it from your profile"}`);
        return !error;
    };

    const doPasskeyLogin = async () => {
        setError("");
        try {
            setLoading(true);

            const { error } = await authClient.signIn.passkey({ fetchOptions: { headers: { "x-captcha-response": captchaToken } } });
            if (error) {
                const message = error.message || error.statusText || "Passkey authentication failed";
                const status = error.status ? ` (${error.status})` : "";
                setError(`${message}${status}`);
                return;
            }

            if (await linkAfterLogin()) return;
            router.push(getCallbackPath(callbackUrl));
        } catch (err) {
            console.error("Passkey login failed", err);
            setError("Passkey login failed");
        } finally {
            setLoading(false);
            resetCaptcha();
        }
    }

    const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        const { name, value } = e.target;
        setFormData({ ...formData, [name]: value });
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setError("");
        setLoading(true);

        try {

            const { error } = await authClient.signIn.email({
                email: formData.email,
                password: formData.password,
                rememberMe: rememberMe
            }, { headers: { "x-captcha-response": captchaToken } })
            if(error) {
                setError(error.message ?? error.statusText);
                setLoading(false);
                return;
            }

            setSuccess(true);
            if (await linkAfterLogin()) return;

            router.push(getCallbackPath(callbackUrl));

        } catch(err: unknown) {
            if(err instanceof Error) {
                setError(err.message || "An error occurred");
            }
        } finally {
            setLoading(false);
            resetCaptcha();
        }
    }

    const buttonColor = success ? "success" : "primary";

    const buttonSx = {
        mt: 3,
        mb: 2,
        py: 1.5,
        height: "48px",
        position: "relative",
        transition: "background-color 0.3s, color 0.3s",
        // Override disabled styles when in success state
        "&.Mui-disabled": {
            backgroundColor: "primary.main",
            color: "white"
        }
    };

    const progressSx = {
        color: success ? green[500] : "inherit",
        position: "absolute",
        top: "50%",
        left: "50%",
        marginTop:  "-12px",
        marginLeft: "-12px",
    };

    return (
        <AuthTemplate form="login" error={error} onClose={handlePasswordForgetClose} resetPasswordOpen={passwordForgetOpen}>
            <Box component="form" onSubmit={handleSubmit} noValidate sx={{ width: '100%' }}>
                <TextField
                    margin="normal"
                    required
                    fullWidth
                    id={useId()}
                    label="E-Mail"
                    name="email"
                    autoComplete="email"
                    value={formData.email}
                    onChange={handleChange}
                />
                
                <TextField
                    margin="normal"
                    required
                    fullWidth
                    name="password"
                    label="Password"
                    type={showPassword ? 'text' : 'password'}
                    id={useId()}
                    autoComplete="current-password"
                    value={formData.password}
                    onChange={handleChange}
                    slotProps={{
                        input: {
                            endAdornment: (
                            <InputAdornment position="end">
                                <IconButton
                                    aria-label="toggle password visibility"
                                    onClick={() => setShowPassword(!showPassword)}
                                    edge="end"
                                >
                                    {showPassword ? <VisibilityOff /> : <Visibility />}
                                </IconButton>
                            </InputAdornment>
                        ),
                        }
                    }}
                />
                <FormControlLabel
                    control={<Checkbox checked={rememberMe} onChange={e => setRememberMe(e.target.checked)} />}
                    label="Stay signed in on this device"
                />
                <LastUsedIndicator loginMethod="email" />
                {error && (
                    <Button href={`/check-email?email=${encodeURIComponent(formData.email)}&callbackUrl=${encodeURIComponent(getCallbackPath(callbackUrl))}`}>
                        Need a new email confirmation link?
                    </Button>
                )}
                <Button
                    // type={(loading || success) ? "button" : "submit"}
                    type="submit"
                    fullWidth
                    variant="contained"
                    color={buttonColor}
                    sx={buttonSx}
                    disabled={loading || success || captchaRequired && !captchaToken}
                >
                    <span style={{
                        visibility: (loading || success) ? "hidden" : "visible",
                        position: (loading || success) ? "absolute" : "static",
                    }}>
                        Log in
                    </span>
                    {loading && <CircularProgress size={24} sx={progressSx} />}
                    {success && <CheckCircle sx={{ ...progressSx, animation: "scale 0.3s"}} />}
                </Button>

                <Box sx={{ display: 'flex', justifyContent: 'flex-end' }}>
                    <Button size="small" onClick={() => setPasswordForgetOpen(true)}>
                        Forgot password?
                    </Button>
                </Box>

                <LoginMethodBox>
                    <Button variant="outlined" fullWidth onClick={() => void doPasskeyLogin()} disabled={loading || success || captchaRequired && !captchaToken}>
                    <Icon className="fa-solid fa-fingerprint" sx={{ mr: 1 }} />
                        Log in with a passkey
                    </Button>
                    {!success && <LastUsedIndicator loginMethod="passkey" />}
                </LoginMethodBox>
            </Box>
        </AuthTemplate>
    );
}


function LoginMethodBox({ children }: { children: React.ReactNode }) {
    return <Box sx={{ mt: 2, display: "flex", flexDirection: "row", gap: 2}}>
        {children}
    </Box>
}
