"use client";

// Lucide uses React context. Export icons through a client boundary so server
// pages can render them without loading that context in the React server runtime.
export * from "lucide-react";
