import { useLayoutEffect } from "react";
import { Direction } from "radix-ui";
import { RouterProvider } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { router } from "@/routes";

function App() {
  const { i18n } = useTranslation();
  const dir = i18n.dir() === "rtl" ? "rtl" : "ltr";
  useLayoutEffect(() => {
    document.getElementById("app-splash")?.remove();
  }, []);
  return (
    <Direction.Provider dir={dir}>
      <RouterProvider router={router} />
    </Direction.Provider>
  )
}

export default App
