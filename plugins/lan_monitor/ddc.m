// Talks DDC/CI to the external monitor of an Apple silicon Mac.
// ddc status | ddc get <hex code>... | ddc caps | ddc set <hex code> <value>
#import <Foundation/Foundation.h>
#import <IOKit/IOKitLib.h>
#import <CoreGraphics/CoreGraphics.h>
#include <time.h>
typedef CFTypeRef IOAVServiceRef;
extern IOAVServiceRef IOAVServiceCreateWithService(CFAllocatorRef, io_service_t);
extern IOReturn IOAVServiceReadI2C(IOAVServiceRef, uint32_t, uint32_t, void *, uint32_t);
extern IOReturn IOAVServiceWriteI2C(IOAVServiceRef, uint32_t, uint32_t, void *, uint32_t);
extern CFDictionaryRef CoreDisplay_DisplayCreateInfoDictionary(CGDirectDisplayID);

static uint64_t deadline = UINT64_MAX;   // no new try after this, so a silent monitor cannot hold status up
static uint64_t now(void) { return clock_gettime_nsec_np(CLOCK_UPTIME_RAW); }

static IOAVServiceRef findMonitor(void) {
    io_iterator_t it; IOAVServiceRef found = NULL;
    if (IOServiceGetMatchingServices(kIOMainPortDefault, IOServiceMatching("DCPAVServiceProxy"), &it)) return NULL;
    for (io_service_t s; (s = IOIteratorNext(it)); IOObjectRelease(s)) {
        NSString *where = CFBridgingRelease(IORegistryEntryCreateCFProperty(s, CFSTR("Location"), kCFAllocatorDefault, 0));
        if (!found && [where isEqual:@"External"]) found = IOAVServiceCreateWithService(kCFAllocatorDefault, s);
    }
    IOObjectRelease(it); return found;
}
// code: the VCP code the reply must be about, or -1. A late reply to an earlier question has a good checksum too.
static BOOL talk(IOAVServiceRef m, uint8_t *body, int n, uint8_t seed, uint8_t *reply, int size, int code) {
    uint8_t p[16]; memcpy(p, body, n); uint8_t c = seed; for (int i = 0; i < n; i++) c ^= p[i]; p[n] = c;
    for (int try = 0; try < 5 && now() < deadline; try++) {
        usleep(20000);
        if (IOAVServiceWriteI2C(m, 0x37, 0x51, p, n + 1)) continue;
        if (!reply) return YES;
        usleep(60000); memset(reply, 0, size);
        if (IOAVServiceReadI2C(m, 0x37, 0x51, reply, size)) continue;
        int len = reply[1] & 0x7f; if (reply[0] != 0x6e || len == 0 || len + 3 > size) continue;
        c = 0x50; for (int i = 0; i < len + 2; i++) c ^= reply[i];
        if (c != reply[len + 2]) continue;
        if (code < 0 || (reply[2] == 2 && reply[4] == code)) return YES;
    }
    return NO;
}
// 0: answered, 1: the monitor says it has no such code, -1: no answer
static int readCode(IOAVServiceRef m, uint8_t code, int *current, int *max) {
    uint8_t r[11], q[] = {0x82, 0x01, code};
    if (!talk(m, q, 3, 0x6e, r, 11, code)) return -1;
    if (r[3]) return 1;
    *current = r[8] << 8 | r[9]; *max = r[6] << 8 | r[7]; return 0;
}
// Asleep also when the monitor is there but macOS has no real external display online.
static BOOL displayAsleep(void) {
    CGDirectDisplayID ids[16]; uint32_t n = 0;
    if (CGGetOnlineDisplayList(16, ids, &n)) return YES;
    for (uint32_t i = 0; i < n; i++) {
        if (CGDisplayIsBuiltin(ids[i])) continue;
        NSDictionary *info = CFBridgingRelease(CoreDisplay_DisplayCreateInfoDictionary(ids[i]));
        if ([info[@"kCGDisplayIsVirtualDevice"] boolValue]) continue;
        return CGDisplayIsAsleep(ids[i]) != 0;
    }
    return YES;
}
static void status(IOAVServiceRef m) {
    // power and input first: they matter most if the time runs out
    static const struct { const char *name; uint8_t code; } items[] = {
        {"power", 0xd6}, {"input", 0x60}, {"brightness", 0x10}, {"contrast", 0x12}, {"volume", 0x62}, {"mute", 0x8d}};
    NSMutableDictionary *out = [NSMutableDictionary dictionaryWithObject:(displayAsleep() ? @YES : @NO) forKey:@"asleep"];
    deadline = now() + 1500 * NSEC_PER_MSEC;
    BOOL answering = YES;
    for (size_t i = 0; i < sizeof items / sizeof *items; i++) {
        int current = 0, max = 0, got = answering ? readCode(m, items[i].code, &current, &max) : -1;
        if (got < 0) answering = NO;
        out[@(items[i].name)] = got ? (id)[NSNull null] : @(current);
    }
    NSData *json = [NSJSONSerialization dataWithJSONObject:out options:NSJSONWritingSortedKeys error:nil];
    printf("%.*s\n", (int)json.length, (const char *)json.bytes);
}
static BOOL number(const char *text, int base, long *out) {
    char *end; *out = strtol(text, &end, base); return *text && !*end;
}
static BOOL allowed(long code, long value) {
    switch (code) {
        case 0x10: case 0x12: case 0x62: return value >= 0 && value <= 100;
        case 0x8d: return value == 1 || value == 2;
        case 0x60: return value == 15 || value == 17 || value == 19;
        case 0xd6: return value == 1 || value == 4 || value == 5;
        default: return NO;
    }
}
int main(int argc, char **argv) { @autoreleasepool {
    if (argc < 2) return 2;
    long code = 0, value = 0;
    BOOL setting = !strcmp(argv[1], "set");
    if (setting && !(argc == 4 && number(argv[2], 16, &code) && number(argv[3], 10, &value) && allowed(code, value))) {
        fprintf(stderr, "that code or value is not allowed\n"); return 2;
    }
    IOAVServiceRef m = findMonitor(); if (!m) { fprintf(stderr, "no external monitor\n"); return 3; }
    if (!strcmp(argv[1], "status")) { status(m); return 0; }
    if (!strcmp(argv[1], "get")) {
        int bad = 0;
        for (int i = 2; i < argc; i++) {
            uint8_t c = strtol(argv[i], 0, 16); int current = 0, max = 0, got = readCode(m, c, &current, &max);
            if (got < 0) { printf("%02x no-answer\n", c); bad = 1; } else if (got) printf("%02x unsupported\n", c);
            else printf("%02x %d %d\n", c, current, max);
        }
        return bad;
    }
    if (!strcmp(argv[1], "caps")) {
        NSMutableData *all = [NSMutableData data];
        for (int at = 0; at < 4096;) {
            uint8_t r[38], q[] = {0x83, 0xf3, at >> 8, at & 255};
            if (!talk(m, q, 4, 0x6e ^ 0x51, r, 38, -1) || r[2] != 0xe3) { fprintf(stderr, "stopped at %d\n", at); break; }
            int n = (r[1] & 0x7f) - 3; if (n <= 0) break; [all appendBytes:r + 5 length:n]; at += n;
        }
        printf("%.*s\n", (int)all.length, (char *)all.bytes); return 0;
    }
    if (setting) {
        uint8_t q[] = {0x84, 0x03, code, value >> 8, value & 255};
        return talk(m, q, 5, 0x6e ^ 0x51, NULL, 0, -1) ? 0 : 1;
    }
    return 2;
} }
