export class HotService {
  run(a: boolean, b: boolean, c: boolean, d: boolean, e: boolean): number {
    let value = 0;
    if (a) value++;
    if (b) value++;
    if (c) value++;
    if (d) value++;
    if (e) value++;
    return value;
  }
}
