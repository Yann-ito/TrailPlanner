import { registerRootComponent } from "expo";
import "./src/location"; // la tâche GPS doit être déclarée avant l'affichage, même quand iOS relance l'application en arrière-plan
import App from "./src/App";

registerRootComponent(App);
