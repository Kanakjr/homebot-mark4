"""Fetches the Material Symbols (Apache 2.0) that stand in for the iPad app's SF Symbols, and writes the name map.
HomeBot itself sends SF Symbols names in talk cards, modes and routines, so the map covers those too."""
import concurrent.futures as f, pathlib, sys, urllib.request
MAP = """
film=movie play.fill=play_arrow! play.rectangle=smart_display moon=bedtime sun.max=light_mode book=menu_book flame=local_fire_department flame.fill=local_fire_department!
frying.pan=skillet thermometer.medium=device_thermostat xmark=close cube.transparent=deployed_code pause.fill=pause! music.note=music_note mic.fill=mic! door.left.hand.open=door_open door.left.hand.closed=door_front
xmark.circle.fill=cancel! plus=add magnifyingglass=search lock=lock list.bullet=format_list_bulleted video.slash=videocam_off chevron.left=chevron_left chevron.right=chevron_right chevron.up=keyboard_arrow_up chevron.down=keyboard_arrow_down
cart=shopping_cart stop.fill=stop! speaker.wave.2.fill=volume_up! speaker.slash.fill=volume_off! lightbulb.led=lightbulb lightbulb.led.fill=lightbulb! lamp.table=table_lamp lamp.table.fill=table_lamp! lamp.desk.fill=desk lamp.floor.fill=floor_lamp!
gamecontroller=sports_esports gamecontroller.fill=sports_esports! waveform=graphic_eq sparkles=auto_awesome sidebar.left=dock_to_right minus=remove eye.fill=visibility! ellipsis=more_horiz drop=water_drop drop.fill=water_drop!
bubble.left=chat_bubble bag=shopping_bag arrow.triangle.2.circlepath.camera=flip_camera_android switch.2=toggle_on star=star star.fill=star! square.grid.2x2=grid_view square.grid.2x2.fill=grid_view! shuffle=shuffle paintpalette=palette
mic.slash=mic_off mic.slash.fill=mic_off! forward.fill=fast_forward! exclamationmark.triangle=warning exclamationmark.triangle.fill=warning! exclamationmark.circle=error exclamationmark.circle.fill=error! display=monitor desktopcomputer=desktop_mac
checkmark.seal=verified checkmark.seal.fill=verified! checkmark=check checkmark.circle=check_circle checkmark.circle.fill=check_circle! arrow.triangle.2.circlepath=sync wind=air powerplug=power lightbulb=lightbulb lightbulb.fill=lightbulb! lightbulb.slash=light_off lightbulb.max=lightbulb
leaf=eco cup.and.saucer=local_cafe circle.dotted=progress_activity chart.bar=bar_chart bolt=bolt arrow.counterclockwise=replay timer=timer calendar=calendar_month wifi.exclamationmark=wifi_off video=videocam video.fill=videocam! takeoutbag.and.cup.and.straw=takeout_dining
server.rack=dns repeat=repeat repeat.1=repeat_one person=person person.2=group key.slash=key_off hand.thumbsdown=thumb_down forward.end.fill=skip_next! backward.end.fill=skip_previous! figure.walk.motion=directions_run figure.walk=directions_walk figure.run=directions_run
externaldrive.badge.exclamationmark=hard_drive circle.lefthalf.filled=contrast circle.fill=circle! calendar.day.timeline.left=view_timeline bookmark.fill=bookmark! bookmark=bookmark arrow.uturn.backward=undo arrow.up.right=arrow_outward arrow.right=arrow_forward aqi.low=airwave
moon.stars=nights_stay cloud=cloud cloud.rain=rainy cloud.bolt=thunderstorm snowflake=ac_unit humidity=humidity_percentage house=home house.fill=home! bed.double=bed clock=schedule alarm=alarm info.circle=info heart=favorite fork.knife=restaurant
indianrupeesign.circle=currency_rupee creditcard=credit_card car=directions_car airplane=flight tram=tram map=map mappin.and.ellipse=location_on tv=tv graduationcap=school wrench.and.screwdriver=build wifi=wifi phone=call envelope=mail gift=redeem
camera=photo_camera globe=public trophy=trophy sportscourt=sports_soccer pawprint=pets keyboard=keyboard power=power_settings_new gearshape=settings apps=apps send=send hifispeaker=speaker headphones=headphones iphone=smartphone
gobackward.10=replay_10 goforward.30=forward_30 hifispeaker.fill=speaker! laptopcomputer=laptop_mac oven=microwave circle=radio_button_unchecked fish=set_meal
""".split()
want = dict(p.split("=") for p in MAP)
want.setdefault("backward.fill", "fast_rewind!")
here = pathlib.Path(__file__).resolve().parent.parent
out = here / "app/src/main/res/drawable"
base = "https://raw.githubusercontent.com/google/material-design-icons/master/symbols/android"
def res(v): return "ic_" + v.replace("!", "_fill")
def get(v):
    p = out / (res(v) + ".xml")
    if p.exists(): return
    n = v.rstrip("!"); u = f"{base}/{n}/materialsymbolsrounded/{n}_wght500{'fill1' if v.endswith('!') else ''}_24px.xml"
    try: t = urllib.request.urlopen(u, timeout=20).read().decode()
    except Exception as e: return f"{v}: {e}"
    # Compose tints icons itself; the theme attribute would only cost a lookup.
    p.write_text(t.replace('    android:tint="?attr/colorControlNormal"', "").replace(' android:tint="?attr/colorControlNormal"', ""))
with f.ThreadPoolExecutor(12) as ex: bad = [b for b in ex.map(get, sorted(set(want.values()))) if b]
print("\n".join(bad) or "all there")
rows = "\n".join(f'    "{k}" to R.drawable.{res(v)},' for k, v in sorted(want.items()))
(here / "app/src/main/java/dev/homebot/app/ui/Symbols.kt").parent.mkdir(exist_ok=True)
(here / "app/src/main/java/dev/homebot/app/ui/Symbols.kt").write_text(f"""package dev.homebot.app.ui

import dev.homebot.app.R

// Made by tools/icons.py. HomeBot and the iPad app speak in SF Symbols names; these are the Android pictures for them.
val symbols: Map<String, Int> = mapOf(
{rows}
)

/** The picture for a name, or a plain dot for one this app has never heard of. */
fun symbol(name: String): Int = symbols[name] ?: symbols[name.removeSuffix(".fill")] ?: R.drawable.ic_circle_fill
""")
