import Homey from "homey";

const { App } = Homey;

export default class MyApp extends App {
  async onInit() {
    this.log("MyApp has been initialized");
  }
}
