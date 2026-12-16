"use client";

import { useColorScheme } from "@mui/material/styles";
import IconButton from "@mui/material/IconButton";
import Tooltip from "@mui/material/Tooltip";
import LightMode from "@mui/icons-material/LightMode";
import DarkMode from "@mui/icons-material/DarkMode";
import SettingsBrightness from "@mui/icons-material/SettingsBrightness";

const NEXT = { system: "light", light: "dark", dark: "system" } as const;
const LABEL = { system: "System", light: "Light", dark: "Dark" } as const;

/** Cycles system -> light -> dark. MUI persists the choice in localStorage ("mui-mode"). */
export default function ColorModeToggle() {
    const { mode, setMode } = useColorScheme();
    // mode is undefined until hydrated; render nothing to avoid a mismatched icon.
    if (!mode) return <IconButton size="small" disabled aria-hidden sx={{ visibility: "hidden" }}><SettingsBrightness /></IconButton>;

    const Icon = mode === "light" ? LightMode : mode === "dark" ? DarkMode : SettingsBrightness;
    return (
        <Tooltip title={`Theme: ${LABEL[mode]}`}>
            <IconButton size="small" onClick={() => setMode(NEXT[mode])} aria-label={`Theme: ${LABEL[mode]}. Switch to ${LABEL[NEXT[mode]]}`}>
                <Icon fontSize="small" />
            </IconButton>
        </Tooltip>
    );
}
