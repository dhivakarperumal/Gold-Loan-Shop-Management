import { useState } from "react";
import { Outlet } from "react-router-dom";

export default function TakeOrdersRouteLayout() {
  const [tackOrdersSearch, setTackOrdersSearch] = useState("");
  return <Outlet context={{ tackOrdersSearch, setTackOrdersSearch }} />;
}
